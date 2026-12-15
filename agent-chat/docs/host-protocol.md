# Host protocol

An agent-chat session runs Claude Code through a host process on the
session's machine, the way the Claude desktop app does. This page is the
contract between that host and the agent-chat mod. Each host unit (run,
inbox, tail, status, history) and the mod's log reader is built from this
page alone. The measurements it rests on are in `stream-findings.md`, and
the fixtures it names are in `test/fixtures/stream/`.

Host protocol version: **1**.

## The parts

- **The host** is one Node ESM script, `host.mjs`, with the Agent SDK
  (`@anthropic-ai/claude-agent-sdk`) as its only dependency. It has the
  subcommands `run`, `send`, `tail`, `sessions` and `version`. `run` is the
  long-lived process. The other four are short calls.
- **The mod** is `mods/agent-chat`. It starts hosts, writes commands, reads
  what the hosts write, and draws the chat.
- **herdr-core** keeps a host alive across Herdr app restarts. A core
  restart or a reboot ends it.

The mod starts a host with `hc`:

```
hc run --bg --json --no-parent --outlive-parent --name ac-<id29> --cwd <folder> [--on <machine>] --label agent-chat.session=<id> -- node <root>/host/<version>/host.mjs run --id <id> [--resume] [--model <model>] [--permission-mode <mode>]
```

- `<root>` is the agent-chat folder on that machine (see "The folder").
  `hc run` gets it as an absolute path, because nothing expands `~` in its
  arguments. For a remote machine the mod first asks the machine's home
  with `exec('node', ['-p', "require('os').homedir()"], {on})`, and a
  start whose home is not an absolute path does not succeed.
- `<version>` is the host version the mod installed there (see "Versions,
  install and update").
- `<id>` is a new lowercase UUID from `randomUUID()`.
- `<id29>` is the first 29 characters of `<id>`, so the terminal's name
  is 32 characters, the most `hc` accepts. `hc` allows only `a-z 0-9 - _ .`
  in a name, starting with a letter or a digit, and a full `ac-<id>` is 39
  characters, which `hc` refuses. The 29 characters still hold 94 random
  bits, so two live hosts with one name are not a real risk. The folder,
  the `agent-chat.session` label and `--id` keep the full `<id>`.
- `<folder>` is the space's folder, with a leading `~` expanded with the
  machine's home, or the machine's home when the space has no folder. At a
  resume it is `state.json`'s `cwd` (see "Ended, with Resume").
- A resume runs `hc run` again with the same name. `hc run --help` says a
  name must be unique only among live terminals, and the old host's
  terminal has finished by then.
- `--on` is there only for a remote machine.
- The mod never adds the `herdr.space` or `herdr.tab` label, so the
  host's terminal gets no pane in the layout. An earlier build added both
  while the development setting `agent-chat.showHost` was on, so the host's
  readable log showed in a pane of the chat's tab (D4). A live check on
  2026-12-01 measured the cost: on a Herdr app restart, every host started
  with those labels ended with `SIGHUP`. Its log shows an `exit` line with
  `signal: SIGHUP`, and `hc` lists its terminal as `killed`. A host started
  without them survived the same restart. So `agent-chat.showHost` now
  shows the host's output inside the chat instead (see "The host view").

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
  `$HERDR_APP_HOME` moves it. The host finds `<root>` as two folders above
  its own `host.mjs`, so it always writes next to the copy it runs from.
- In the repository the host lives in `mods/agent-chat/host/`, with
  `version.json`, `package.json`, which pins the SDK to 0.3.332, and
  `package-lock.json`. The installer, `install.cjs`, lives there too, and
  the install does not copy it. Git ignores the folder's `node_modules/`.
  CI installs the SDK there with `npm ci --omit=optional`. A host run
  from that folder would take `mods/` as `<root>` and write `mods/hosts/`
  into the repository and the mod's live link. So the install never runs
  `host.mjs` from the source tree, only from `<root>/host/<version>/`.
- `<id>` is the session's id: the Claude Code session id the host started
  or resumed, a lowercase UUID such as `5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11`.
  The host refuses any other shape, so the id is safe in a path, and so is
  the `hc` name the mod derives from it.
- `<first seq>` is the `seq` of a segment's first line, as 12 digits with
  leading zeros, such as `000000000001.jsonl`. Name order is seq order.
- `<time>` is `Date.now()` as 13 digits with leading zeros. `<uuid>` is a
  random lowercase UUID, which is also the command's `id`. Name order is
  send order.
- Every file is UTF-8. `state.json`, `init.json` and `live.json` hold one
  JSON object. A log segment holds one JSON object per line, ending in
  `\n`.
- Times are milliseconds since the Unix epoch on the host's machine, as
  `Date.now()` gives them.
- Readers ignore fields and log kinds they do not know.

Who writes what:

| File | Written by | Read by |
|---|---|---|
| `lock` | host `run` | host `run` |
| `state.json` | host `run` | mod, `tail`, `sessions` |
| `init.json` | host `run` | mod, `tail` |
| `live.json` | host `run` | mod, `tail` |
| `log/*.jsonl` | host `run`, append only | mod, `tail` |
| `in/*.json` | mod (local), `send` (remote) | host `run`, which deletes each file it applies |

- The host replaces `state.json`, `init.json` and `live.json` atomically:
  it writes `.<name>.tmp` in the same folder, then renames it into place.
- The host appends whole lines to the newest segment, one `write` per line.
  A reader that finds a last line without `\n` treats it as not yet
  written and reads it again later.
- The mod cannot rename files, so a new inbox file may be seen half
  written. Whether `writeTextFile` makes that possible for a new file is
  not measured. The host handles it either way (see "The inbox").
- The log is split into segments, not one `out.jsonl`, because the mod can
  read a file only whole, and `readTextFile` stops at 1 MiB. A segment is
  small enough to read whole each time it grows.

### Who may read and write

The host folder holds each tool call's full input, and a file in `in/` can
run a `!` line or approve a permission. So:

- `hosts/`, `hosts/<id>/`, `log/` and `in/` are mode 0700. The host makes
  them so, and at every start it sets them so again.
- Every file the host writes there is mode 0600. It creates each file, the
  temporary ones included, with that mode.
- The mod cannot set a file's mode. Its `in/` files are safe because `in/`
  is 0700.
- The host applies only `in/` files owned by its own user. It renames any
  other to `<name>.bad` and writes a `notice` with `level: "error"`.
- `host/<version>/` holds only code, and keeps npm's default modes.

### Ids

Every id in a name or a command is a lowercase UUID: 8, 4, 4, 4 and 12
characters of `0-9a-f`, joined with `-`. Every subcommand that takes
`--id` checks it this way before it touches a file. The host and `send`
check a command's `id` the same way.

## Limits

This table names the bounds that several sections share, and those
sections use the names. A bound that only one section uses is stated as a
figure in that section, such as the 2 KiB of a `notice` text.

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
| live text | 64 KiB | Text kept per block in `live.json`. The **string** bound does not apply there |
| live rate | 100 ms | Shortest time between two `live.json` writes |
| history | 500 entries or 4 MiB | `history` lines written at a resume. The 4 MiB counts each line as written, line break included |
| message | 64 KiB | The text of one `user` or `edit` command |
| pending | 20 items and 96 KiB of text in all | Queued items plus items sent and not yet taken |
| bang command | 16 KiB | The command of one `!` line |
| stop | 5 s | Wait for Claude Code to end after `stop` or a signal, and again after `SIGKILL` |
| start wait | 30 s | Wait for a new host's `state.json` after `hc run`, before the mod attaches |
| split check | 0.5 s | How long a split that opens a chat pane waits for that pane to show in Herdr's pane list |
| start hand-off | 30 s | Age of an `agent-chat.start` entry, past which a pane takes it as no start |
| bang output | the last 30,000 characters, at most 24 KiB | Output kept per stream of one `!` line |
| tasks | 50 | Tasks listed in `state.json` |
| bang time | 120 s | Run time of one `!` line |
| argument | 96 KiB | One argument the mod passes through `exec` |
| tail wait | 25 s at most | One long-poll. `tail` waits only when `--wait` is given. The mod passes 20 s |
| tail bytes | 256 KiB by default, 1 MiB at most | Log text in one `tail` reply |
| tail settle | 100 ms | Time `tail` waits after the first change, to batch |
| window | 300 rows and 2 MiB of row text | What the mod holds per chat |
| attach read | 1 MiB | Log the mod reads when it attaches |
| retention | 30 days | How long an ended or lost host's folder stays |

Sizes are bytes of UTF-8. The text sizes of **message** and **pending** are
measured as the text's JSON-escaped form, as it appears in a log line, so
escaping can never push such text past its limit.

## Starting a host: `run`

```
node host.mjs run --id <id> [--resume] [--model <model>] [--permission-mode <mode>] [--claude <path>]
```

- `--id` is required. Without `--resume`, the host starts a new Claude Code
  session whose session id is `<id>`. With `--resume`, it resumes the
  session that `state.json`'s `session_id` names, or `<id>` when there is no
  `state.json`.
- `--model` and `--permission-mode` set the session's model and mode. The
  mode is `default` unless `--permission-mode` names another: `default`,
  `acceptEdits`, `bypassPermissions`, `plan`, `dontAsk` or `auto`. A new run
  starts from these arguments, never from the old run's `state.json`.
- `--claude` names the `claude` program to run, as a path to a file.
  Without it, the host takes the first executable `claude` file in the
  absolute folders of its `PATH`, then `~/.local/bin/claude`.
- The working folder is the process's own, which `hc run --cwd` sets.
- An argument given twice, an unknown argument, or a valued argument with
  no value or an empty one is a bad argument.

### Startup, in order

1. Check the arguments. On a bad argument or an `<id>` that is not a
   lowercase UUID, print the reason on stderr, exit with code 2, and write
   nothing.
2. Read `version.json` next to `host.mjs`, load the SDK, and read
   `claudeCodeVersion` from the SDK's own `package.json`. If any of these
   fails, print the reason on stderr, exit with code 4, and write nothing.
3. Make `hosts/<id>/` and take `lock` (see "The lock"). If another host
   holds it, print the reason, exit with code 3, and touch nothing else in
   the folder.
4. Check every other folder under `hosts/` whose name is a lowercase UUID.
   If one whose lock is held has a `state.json` `session_id` that is the
   session this run would start or resume, as after `/clear`, refuse with
   code 3. Then read the Claude Code session records, the `*.json` files in
   `sessions/` under `CLAUDE_CONFIG_DIR`, or under `~/.claude` when that
   variable is unset. Every Claude Code launch writes one, an Agent SDK
   launch such as another app's included, and its `sessionId` names the
   session it holds. If a record's `sessionId` is this session and its
   `pid` runs, refuse with code 3, and name that pid on stderr. A record
   whose `pid` is gone is stale, and the host ignores it. So does a file it
   cannot parse. If the `sessions/` folder is missing, no process holds the
   session. If the folder exists but cannot be read, refuse with code 3,
   because the host cannot tell. This check runs before the host starts its
   own Claude Code, so that child's record never refuses its own host.
   Before it exits at either refusal, the host deletes `lock` only if
   `lock` still names its own pid, and deletes `hosts/<id>/` only if this
   run made the folder and it is empty. Two writers, a host or any other
   Claude Code, never write to one transcript.
5. Delete each sibling folder under `hosts/` whose lock is not held and
   whose host is old: `state.json` `ended.at` older than **retention**, or,
   when `ended` is null because the host was lost, `beat_at` older than
   **retention**.
6. Check that `lock` still names this host's pid. If not, another host
   took the lock while this one checked its siblings: exit with code 3
   before touching any old run file.
7. Set `run` to the old `state.json` `run` plus 1, or 1. Delete the old
   `log/`, `live.json`, `init.json` and every file in `in/`. Set `hosts/`,
   `hosts/<id>/`, `log/` and `in/` to mode 0700. The mod sees the new `run`
   and starts its rows again (see "Attach"). The mod has already taken the
   old run's unsent messages from `state.json` (see "Ended, with Resume").
8. Write `state.json`.
9. Find `claude`, as `--claude` says.
10. Write the `start` line as seq 1. Its `claude` is the program found, or
    null.
11. If no `claude` was found, write `exit` with reason `claude-not-found`
    and exit with code 5.
12. With `--resume`, write `history` lines from the session's transcript,
    then `history_end` (see "History"). No `sdk` line comes before
    `history_end`, because the SDK starts only in the next step.
13. Start the SDK's `query()` (below). When its initialize response
    arrives, write `init.json`, then the `initialize` line, then the
    version notice when one is due (see "Mismatch").
14. Apply the inbox and copy SDK messages to the log until Claude Code exits
    or a `stop` command arrives.

### The lock

`lock` holds `{"pid": <pid>, "at": <time>}`, the host's process id and the
time it took the lock. The host never rewrites it.

**Creating it.** The host writes that content to a temporary file
`.claim.<uuid>.tmp` in the same folder, created exclusively with mode 0600,
then hard-links it to `lock` and deletes the temporary file. The link fails
when `lock` exists. So `lock` never shows without its content, and only one
starter can create it.

**A held lock.** A process id alone proves nothing after a reboot, because
the number can belong to another process. A lock is held only when both
hold:

- the process `lock` names is running. A process the checker may not
  signal counts as running.
- `lock`'s own `at`, or `state.json` `beat_at`, is younger than **stale**.
  The young `at` covers the time before the host's first `state.json`, so
  a second host can never start in that window. When the process runs and
  both are older, the checker waits 2 × **beat** and reads `lock` and
  `state.json` again, because a host that just woke from sleep beats within
  one **beat**. Only when both are still older than **stale**, or the
  process has gone, is the lock free.

`run`, the prune in step 5, the installer's prune and `tail`'s `alive` all
use this rule.

**Taking over a free lock.** One starter at a time, through an exclusive
gate file `.takeover` in the same folder:

1. Read `lock`'s text, then check that the lock is free. If it is held,
   refuse with code 3.
2. Create `.takeover` the same way as `lock`. If it exists and its `at` is
   younger than **stale**, another starter is taking over: refuse with
   code 3. If it exists and is older, delete it and start again at step 1.
3. Holding the gate, delete `lock` only if its text is still the text read
   in step 1, then create `lock`. Delete `.takeover` in either case.
4. A starter that has not created `lock` after three tries refuses with
   code 3.

So a takeover never deletes a lock it did not read.

**Ownership.** The host checks that `lock` still names its own pid at
startup (step 6), at every **beat**, before it deletes `lock` at a refusal,
and before it writes `exit`. When the check fails while the host runs, the
lock is lost (see "Exit").

**Known residual.** A taker that crashed leaves a stale `.takeover`. If two
starters then both find it stale, and the OS pauses one of them between
reading the gate and deleting it, both can pass the gate. The ownership
checks at startup and at every **beat** stop the one that lost `lock`
within about one **beat**.

### SDK options

The host calls `query()` with an async-iterable prompt that it feeds from
the inbox, and these options:

- `pathToClaudeCodeExecutable`: the `claude` found above. The host never
  runs the SDK's bundled binary, and it installs the SDK without optional
  packages.
- `cwd`: the process's working folder.
- `sessionId: <id>` for a new session, `resume: <session id>` with
  `--resume`.
- `permissionMode`: `default`, or `--permission-mode`. The host always
  passes it, because a user's `permissions.defaultMode` can be `auto`, and
  then no call would reach `canUseTool`.
- `model`: `--model`, when given.
- `settingSources: ['user', 'project', 'local']`, so the session loads the
  same settings, hooks, plugins and commands as a terminal session.
- `includePartialMessages: true` (D13).
- `thinking: {type: 'adaptive', display: 'summarized'}`, so thinking rows
  have text.
- `extraArgs: {'replay-user-messages': null}`. The SDK does not add
  `--replay-user-messages` itself.
- `canUseTool`: the host's request handler (see "Permissions and
  questions").
- `stderr`: each line that is not blank becomes a `notice` with `level:
  "warn"` and `source: "claude-stderr"`. The host also keeps the newest
  8 KiB of stderr to tell why Claude Code failed.
- `env`: the child environment below.

The host serves no other kind of control request. It registers no SDK
hooks, no SDK MCP servers, no elicitation handler and no dialog handler.
SDK 0.3.332 handles Claude Code's other four requests itself and never
passes them to the host:

- `elicitation` gets the answer `{action: "decline"}`.
- `hook_callback` and `mcp_message` get an error response, because no
  callback or server of that name is registered.
- `request_user_dialog` is not sent at all. Claude Code sends a dialog
  kind only to a session where a client declared it in the initialize
  request's `supportedDialogKinds`, and the host declares none. If one came
  anyway, the SDK would give it no answer and leave it to Claude Code's own
  deadline.

So the host never sees these requests and cannot write a `notice` for them.

When `query()` fails before the initialize response or while the host reads
its messages, the host checks the error text and Claude Code's stderr:

- `Session ID <id> is already in use`: `exit` with reason
  `session-exists` and code 6.
- `No conversation found with session ID`: `exit` with reason
  `session-not-found` and code 6.
- Anything else: `exit` with reason `claude-failed` and code 1. When the
  text says `terminated by signal <name>`, `exit.signal` names the signal.

### The child environment

The host builds Claude Code's environment from its own, with these changes:

- Removed: `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_SSE_PORT`,
  so the child does not take on the settings of a Claude Code session that
  started the host. The SDK then sets its own entrypoint.
- Removed: `HC_TERMINAL_ID` and every other `HC_` and `HERDR_` variable.
  The host's terminal is not the session's terminal, so a hook or tool
  that reads these variables must not act for the session as if it ran
  in that terminal.
- Everything else, `PATH`, `HOME` and `ANTHROPIC_` variables included,
  passes through.

The same environment is used for `!` lines.

### Exit

The host exits when Claude Code exits, or after a `stop` command. It never
starts Claude Code again by itself (D6).

1. Write `cancelled` for every open request, with reason `host-ended`.
2. Write `exit`, then `state.json` with `ended` set. In that same write,
   `ended.unsent` takes the held items and `queue.items` becomes empty, so
   `state.json` never holds the queue twice. The status was already
   cleared when the run began to end (see "Status in Herdr").
3. Delete `lock` and exit.

On `stop`, the host closes Claude Code's input, waits up to **stop**, then
kills it.

| Code | Reason in `exit` | Meaning |
|---|---|---|
| 0 | `claude-exited`, `stopped` or `signal` | Claude Code ended normally, or the mod or a signal to the host ended it on request |
| 1 | `claude-failed` or `host-error` | Claude Code exited with an error, or the host failed. `host-error` carries the host's stack in `error` |
| 1 | none, no `exit` line | The lock was lost (below) |
| 2 | none | Bad arguments, nothing written |
| 3 | none | Another host runs for this id or this session, another Claude Code process holds this session, the Claude Code session records cannot be read, or another host took the lock during startup, nothing written |
| 4 | none | The install is broken, such as a missing SDK, nothing written |
| 5 | `claude-not-found` | No `claude` program |
| 6 | `session-exists` or `session-not-found` | The session id cannot be used |

**Lock lost.** A running host whose `lock` no longer names its pid stops
within one **beat**. It stops beating, stops writing `live.json`, and
closes the SDK's query. It writes nothing more to the folder: no `exit`
line, `state.json` keeps `ended` null, and `lock` and the other files stay
as the new owner left them. It prints `<time> exit lock-lost 1` on its
terminal, a reason on stderr, and exits with code 1. During startup the
same case exits with code 3 at step 6, before it touches the old run's
files.

**Signals.** The host handles `SIGTERM`, `SIGHUP` and `SIGINT` from
startup step 8 on, before it writes its first `state.json`. With
`--resume`, a signal the host handles during the history replay keeps the
SDK from starting, and the host goes on at step 3 below. Otherwise the
host handles it once the SDK has started, at step 1. On the first of
these signals:

1. The host closes the SDK query and waits up to **stop** for Claude Code
   to end. If Claude Code still runs, the host kills it with `SIGKILL` and
   waits up to **stop** more for it to end.
2. A second signal during that wait skips the rest of it, and the host
   kills Claude Code at once.
3. The host then checks `lock`. If `lock` still names its pid, the host
   ends as "Exit" describes: an `exit` line with reason `signal`, code 0,
   the signal's name in `signal` and `error` null, then `state.json` with
   `ended` set, and `lock` deleted. If `lock` names another host, the host
   takes the lock-lost path above: exit code 1 and nothing more written.

The host reaches Claude Code's process through the SDK query's
`transport.process`, an internal field of SDK 0.3.332 that no public type
declares. The SDK pin holds it in place, so a new SDK version must be
checked for it. The kill goes to Claude Code's own process id, not to a
process group. So a tool or `Bash` process that Claude Code started can
outlive a forced kill (see "Not yet measured").

A signal that arrives earlier, while the host takes the lock, checks its
siblings or deletes the old run's files, meets no handler. Node's default
ends the process at once. It writes no `exit` line, and `lock` stays until
the process has gone. Claude Code has not started yet, so no process is
left behind.

The host also prints one readable line per log line on its own terminal,
such as `14:02:11 request Bash: touch x.txt`, for debugging (D4). Only the
chat's host view reads that output, and only while `agent-chat.showHost`
is on (see "The host view").

## The log

Every log line has this envelope, plus the fields of its kind:

```json
{"seq": 42, "at": 1795430400000, "kind": "sdk"}
```

- `seq` starts at 1 in each run and goes up by 1 with each line.
- A line is at most **line**, by the cut rule below.
- A segment is at most **segment**. A line that would pass that starts a
  new segment, whose name is that line's `seq`. A segment always holds at
  least one line.
- When a run's segments pass **run log**, the host deletes the oldest
  segment and raises `first_seq` in `state.json`.
- Partial messages never go to the log. They go to `live.json`.

### The cut rule

Every log line passes this rule before the host writes it, whatever its
kind:

1. Cut each string anywhere in the line that is longer than **string** to
   its first **string**, at a character boundary. List the cut paths in
   `cut`, such as `"cut": ["msg.message.content.0.content"]`. The `text` of
   a queued item, in `queue` and `exit` lines, is never cut: **message**
   and **pending** bound it, and a cut text would come back shortened at a
   Resume.
2. If the line is still longer than **line**, keep only the fields the
   table below names for its kind, and add `"dropped": true`.

| Kind | Fields kept when dropped |
|---|---|
| `sdk`, `history` | `msg.type`, `msg.subtype`, `msg.uuid`, `msg.message.id`, `msg.parent_tool_use_id` |
| `request` | Every field but `input` and `suggestions` |
| any other kind | Every field that is not a string, an object or a list |

A dropped line has no `cut` list.

Most kinds cannot reach step 2, because their own limits keep them small:

- `queue` and `exit` carry at most **pending** of item text, measured
  escaped, plus fields of fixed size for at most 20 items. So they always
  fit in **line**, and they are never dropped. `withdrawn` carries no
  text.
- `bang` carries at most **bang command**, and `bang_result` at most
  **bang output** per stream.
- `notice` text, `ack.message` and `exit.error` are at most 2 KiB each.
- `initialize` carries no response (see below).

A card for a `request` with `dropped: true` says that the input was too
large to show, and still offers Allow and Deny. A question card offers
Cancel only, because its answer must name each question's exact text. The
same holds for a question whose `cut` list names a path under `input`. The
host holds the full request in memory, so its decision never depends on
what was cut.

### `start`

The first line of every run.

```json
{"seq": 1, "at": 1795430400000, "kind": "start", "protocol": 1, "version": "1.0.0", "run": 3, "id": "5f0c…", "session_id": "5f0c…", "resume": true, "cwd": "/Users/you/Developer/project", "claude": "/Users/you/.local/bin/claude", "sdk": "0.3.332", "node": "v24.1.0"}
```

### `history` and `history_end`

Written only at a resume, right after `start` and before any `sdk` line.
Each `history` line carries one transcript entry in `msg`, oldest first,
in the shape of an `sdk` line's message. See "History".

```json
{"seq": 2, "at": 1795430400000, "kind": "history", "msg": {"type": "system", "subtype": "compact_boundary", "uuid": "…", "session_id": "5f0c…", "parent_tool_use_id": null, "timestamp": "2026-12-01T16:43:58.186Z", "compact_metadata": {"trigger": "auto", "pre_tokens": 229252}}}
{"seq": 3, "at": 1795430400000, "kind": "history", "msg": {"type": "user", "uuid": "…", "session_id": "5f0c…", "parent_tool_use_id": null, "timestamp": "2026-12-01T16:43:58.190Z", "message": {"role": "user", "content": "…"}, "isCompactSummary": true}}
{"seq": 4, "at": 1795430400000, "kind": "history_end", "count": 2, "skipped": 0}
```

`msg` takes these fields from the transcript entry:

| Field | From the entry |
|---|---|
| `type` | `type`: `user`, `assistant` or `system` |
| `subtype` | `subtype`, only on `system`, where it is always `compact_boundary` |
| `uuid` | `uuid` |
| `session_id` | `sessionId` |
| `parent_tool_use_id` | Always null |
| `timestamp` | `timestamp` |
| `message` | `message`, on `user` and `assistant` |
| `tool_use_result` | `toolUseResult`, on a `user` entry that has it |
| `is_meta` | `true`, on a `user` entry whose `isMeta` is true |
| `isCompactSummary` | `true`, on a `user` entry whose `isCompactSummary` is true |
| `compact_metadata` | `trigger` and `pre_tokens` from `compactMetadata.trigger` and `compactMetadata.preTokens`, on `system` when `compactMetadata` is an object |

A field that the entry does not have is left out.

- `count` is the number of `history` lines written.
- `skipped` counts the older entries that **history** left out.

### `initialize`

The initialize response arrived, and `init.json` now holds it. Written once
per run. The line carries only the Claude Code version, because the
response can be larger than **line**. Readers take the response from
`init.json`.

```json
{"seq": 4, "at": 1795430400000, "kind": "initialize", "claude_code_version": "2.1.332"}
```

### `sdk`

Every message the SDK's iterator gives, in `msg`, unchanged except for the
cuts above. Two message types stay out of the log:

- `stream_event`, which goes to `live.json`.
- `system/thinking_tokens`, whose latest values go to `live.json`.

So `sdk` lines carry `system/init` (at the start of every turn),
`system/status`, `system/task_*`, `system/compact_boundary`, `system/api_retry`, `assistant` (one line per content
block), `user` (tool results, the sub-agent's prompt, and replays with
`isReplay: true`), `result`, `rate_limit_event` and any type the SDK adds
later. SDK 0.3.332 drops every message marked `sdk_host_only`, Claude
Code's `system/session_state_changed` among them, so those never reach the
log. An SDK that passes one on gets an `sdk` line like any other message.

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
- `suggestions`, `description`, `blocked_path` and `decision_reason_type`
  are what the SDK passed to `canUseTool`, or null.
- `agent_id` and `parent_tool_use_id` name the sub-agent that asks, or are
  null for the main session (see "Sub-agents").

### `answered`

A request got its first answer. Every mod copy withdraws the card.

```json
{"seq": 31, "at": 1795430400000, "kind": "answered", "request_id": "…", "behavior": "allow", "always": true, "rules": ["Bash(touch x.txt)"], "interrupt": false, "by": "<command id>"}
```

### `cancelled`

A request ended with no answer.

```json
{"seq": 32, "at": 1795430400000, "kind": "cancelled", "request_id": "…", "reason": "withdrawn"}
```

- `reason` is `withdrawn` when Claude Code withdrew it (the SDK aborted the
  `canUseTool` signal, after `control_cancel_request` or an interrupt), or
  `host-ended`.

### `queue`

The whole queue, after each change (D7).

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
  queued item in it. `context` counts the `!` results it carried.
- `taken`: Claude Code took the message into the conversation, shown by its
  replay. `replay_uuid` is the replay's `uuid`.
- `withdrawn`: the message left Claude Code after `sent` and before
  `taken`, through an `unqueue` or an interrupt (see "Interrupt").
  `requeued` is true when the host put its items back in the queue.
  `context` counts the `!` results the message carried, which go back to
  the held context (see "`!` lines").
- A message gets `taken` or `withdrawn`, never both, with one exception: a
  replay that arrives after `withdrawn` still gets `taken`, and the host
  then removes its requeued items from the queue.

### `bang` and `bang_result`

A `!` line the host runs (D8).

```json
{"seq": 70, "at": 1795430400000, "kind": "bang", "qid": "<command id>", "command": "git status"}
{"seq": 71, "at": 1795430400000, "kind": "bang_result", "qid": "<command id>", "code": 0, "signal": null, "stdout": "…", "stderr": "", "stdout_cut": 0, "stderr_cut": 0, "timed_out": false, "duration_ms": 140}
```

- `code` is the exit code, or null when a signal ended the command.
  `signal` is the signal's name, such as `SIGTERM`, or null.
- `stdout_cut` and `stderr_cut` count the bytes dropped from the start of
  each stream by **bang output**.
- `timed_out` is true when **bang time** ended the command.

### `ack`

The answer to one inbox command.

```json
{"seq": 72, "at": 1795430400000, "kind": "ack", "cmd_id": "<command id>", "cmd": "user", "from": "<mod copy>", "ok": true, "result": {"state": "queued"}}
{"seq": 73, "at": 1795430400000, "kind": "ack", "cmd_id": "<command id>", "cmd": "answer", "from": "<mod copy>", "ok": false, "error": "already-answered", "message": null, "paths": null}
```

| Field | Type | Meaning |
|---|---|---|
| `cmd_id` | string or null | The command's `id`, null when the file held none that could be read |
| `cmd` | string or null | The command's `cmd`, null when unreadable |
| `from` | string or null | The command's `from` |
| `ok` | boolean | Whether the command was applied |
| `result` | object | Present when `ok` is true, as the command table says |
| `error` | string | Present when `ok` is false: one of the error codes in "The inbox" |
| `message` | string or null | Human text for the error, at most 2 KiB. Set for `claude` (Claude Code's own error text) and `unreadable` (the parse error) |
| `paths` | list of strings or null | Set for `missing-path`: the paths that do not exist |

### `notice`

Something the user may need to see that is not a Claude Code message.

```json
{"seq": 80, "at": 1795430400000, "kind": "notice", "level": "warn", "source": "claude-stderr", "text": "…"}
```

- `level` is `info`, `warn` or `error`. `source` is `host` or
  `claude-stderr`.
- `text` is at most 2 KiB. The host writes at most 50 `notice` lines a
  minute, and then one line saying how many it left out.

### `exit`

The last line of a run.

```json
{"seq": 900, "at": 1795430400000, "kind": "exit", "code": 0, "signal": null, "reason": "claude-exited", "error": null, "unsent": [{"qid": "<command id>", "text": "Then run the tests.", "paths": []}]}
```

- `code` is the host's exit code. `signal` is the name of a signal, or
  null. With reason `signal` it names the signal the host got, such as
  `SIGTERM`. With reason `claude-failed` it names the signal that ended
  Claude Code, when the error text says so.
- `error` is a string of at most 2 KiB, the host's or Claude Code's error
  text, or null when the reason is `claude-exited`, `stopped` or `signal`.
- `unsent` lists the queued items that never went out, in queue order, as
  `{qid, text, paths}`, so the mod can put them back in the composer.
  `state.json` `ended.unsent` holds the same list.

## Partial messages: `live.json`

Streaming text shows from the start (D13). The partials live in
`live.json`, never in the log, so the log grows only by whole messages.

```json
{"protocol": 1, "run": 3, "rev": 118, "at": 1795430400000, "thinking_tokens": 812, "message": {"api_message_id": "msg_…", "parent_tool_use_id": null, "blocks": [{"index": 0, "type": "thinking", "text": "…", "cut": 0, "seq": 140}, {"index": 1, "type": "text", "text": "Here is the plan", "cut": 0, "seq": null}]}}
```

- The host builds `message` from `stream_event` lines: `message_start`
  opens it, `content_block_start` adds a block, each delta adds to the
  block's `text` (`text_delta`, `thinking_delta`, or `input_json_delta` for a
  `tool_use` block, which also has `name` and `id`), and `message_stop`
  ends it.
- A block keeps at most **live text** of UTF-8, the newest part, cut at a
  character boundary. `cut` counts the characters dropped from its start.
  **string** does not bound `live.json`: one block's text can reach
  **live text**, twice **string**. The whole file stays within **live**:
  when it would not, the host cuts the oldest blocks further, the same
  way.
- Stream events of a sub-agent, with a `parent_tool_use_id`, are ignored.
- When the complete `assistant` line of a block is in the log, the host sets
  the block's `seq` to that line's `seq`. The mod hides a live block whose
  `seq` it has already read. So the whole block never shows twice and never
  goes missing.
- After `message_stop`, after an interrupt (`abandoned_blocks`), and at
  exit, `message` becomes null.
- `thinking_tokens` is the latest `estimated_tokens` of
  `system/thinking_tokens` in this turn, or null. A `result` sets it back
  to null.
- `rev` goes up with each write. The host writes at most once per **live
  rate**, and always right after a block's `seq` is set.
- Sub-agents' model calls send no partials, so `message` always belongs to
  the main session.

## `state.json`

The heartbeat, and everything a mod needs to draw the session right after it
attaches.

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
  "model": "claude-opus-5-5",
  "permission_mode": "default",
  "effort": null,
  "session_state": "requires_action",
  "first_seq": 1,
  "segments": [{"first": 1, "bytes": 262000}, {"first": 812, "bytes": 40311}],
  "requests": [],
  "queue": {"paused": false, "items": []},
  "bangs": [],
  "pending_context": 0,
  "tasks": [],
  "ended": null
}
```

- The host writes it at least every **beat**, and right after any field
  but `beat_at` changes.
- It is at most **state**, so `readTextFile` always reads it whole. Every
  string in it passes step 1 of the cut rule, with the same exception for
  queued item text in `queue.items` and `ended.unsent`. The queue, or
  `ended.unsent` after exit, is bounded by **pending**, the one running `!`
  line in `bangs` by **bang command**, and `tasks` by **tasks**: the oldest
  tasks leave first, and each `description` and `step` is cut to 1 KiB.
  Together these stay well under **state**. At exit `queue.items` is empty
  and every request has been cancelled, so the exit write fits as well.
  Requests have no such bound while the host runs, so when the file would
  still pass **state**,
  the host turns requests into stubs, the largest first, until it fits. A
  stub is `{request_id, type, tool_name, tool_use_id, agent_id, seq, stub:
  true}`, and the mod reads the full request from the log line at `seq`.
  When the attach read starts after `seq`, the mod reads that line on its
  own before the attach read: locally the one segment that holds it,
  remotely `tail --from <seq> --max-bytes 1`, which brings that line alone.
  When that read fails, such as a local read error or a remote fetch over a
  dropped link, the mod tries it again later: locally on each **beat**,
  remotely after each later `tail` reply, so once the long-poll recovers.
  It tries again only while the newest `state.json` still lists the stub,
  and it runs one such read at a time. Only when that segment is gone does
  the card offer Cancel only.
- `session_id` is the id Claude Code reports in `system/init`. It starts as
  `<id>`. It changes when the session changes its id, such as after
  `/clear`, and a resume then uses the new id.
- `session_state` is `idle`, `running` or `requires_action`. The host
  derives it, because SDK 0.3.332 hides Claude Code's own
  `session_state_changed` (see "`sdk`"):
  - `idle` at start, before any turn.
  - `running` on each `system/init`, and when the host sends a message
    while the session is `idle`.
  - `requires_action` while at least one request is open. When the last
    open request is answered or withdrawn, it goes back to `running`.
  - `idle` on each `result`.
  - A `system/session_state_changed` that the SDK passes on sets it to
    that message's `state`, over the rules above.
- `model` starts as `--model`, or null, and then comes from the latest
  `system/init` or `set_model` result. `permission_mode` starts as
  `--permission-mode`, or `default`, and then comes from the latest
  `system/init`, `system/status` or `set_permission_mode` result.
- `effort` starts as null, the model's default, in every run, and then comes
  from the latest ok `set_effort`. Host 1.4.0 added it, so a mod treats it
  as unknown when it is absent.
- `segments` lists the log's segments, oldest first.
- `requests` holds every open request, each as its `request` line with
  `seq` and without `kind`.
- `queue` is the latest `queue` line without `seq`, `at` and `kind`.
- `bangs` lists the `!` lines that run now: `[{qid, command, at}]`.
- `pending_context` counts the `!` results that wait for the next user
  message.
- `tasks` lists the tasks started and not yet ended: `[{task_id,
  tool_use_id, description, subagent_type, task_type, started_at, step,
  last_tool_name, usage}]`. `task_started` adds a task, replacing one with
  the same `task_id`, with the task's own `description` and a null `step`.
  `task_progress` sets `step` from its own `description`, and updates
  `last_tool_name` and `usage`. The task's `description` stays.
  `task_notification` removes it, and so does `task_updated` whose
  `patch.status` is `completed`, `failed` or `killed`.
- `ended` is null while the host runs. At exit it becomes `{at, code,
  reason, unsent}`, with `unsent` as in the `exit` line, and `beat_at` stops
  changing. A lost host leaves `ended` null, and then `queue.items` is the
  record of its unsent messages.

## `init.json`

The initialize response, unchanged but for cuts: `commands`, `models`,
`agents`, `output_style`, `available_output_styles`, `account`, `pid`,
`claude_code_version`, `current_permission_mode` and the rest. A mod that
attaches late gets the command list, models and agents from it without
reading the log. The host writes it once per run, before the `initialize`
line.

- It aims at **init**. Every string in it is cut to 2 KiB, which covers
  long command and skill descriptions. No `cut` list records these cuts.
- If it still passes **init**, the host drops each command's
  `description` and `argumentHint` and adds `"dropped": true`. If it then
  still passes **init**, the host drops each agent's and model's
  `description` as well.
- If it still passes **init** after both steps, the host writes it as it
  is. A reader that finds it over **init** treats it as unreadable.

### Starting

A slow SessionStart hook can hold Claude Code's `initialize` answer for
minutes: on 2026-12-01 one held it about 3 minutes. While a session pane is
attached and has read neither an `initialize` line nor an `init.json` in
this run, it shows that Claude Code is starting: in place of the empty chat
when it has no rows, and as a status line above the composer when it has
rows. It counts `sdk` lines whose `msg` has `type: "system"`,
`hook_event: "SessionStart"` and `subtype` `hook_started` or
`hook_response`, matched by `hook_id`, and shows how many have answered
and the `hook_name` of each that has not. It keeps at most 50 hooks and
120 characters of each name. An `initialize` line or an `init.json` ends the
state, and a new run starts it again. An ended session never shows it.

The host takes no inbox command before `initialize`. While the state
shows, a pending row that is still sending shows that it waits for Claude
Code to start, not that it is being sent. The host's ack ends that, and
so does the end of the state, after which an unacked row shows as sending.

A pane can take messages before it attaches, while it waits for the
install check or for the host it started to write `state.json`. The
pane holds each such message, empties the box and says that the message
waits for the host. It writes nothing to `in/` yet, because a new run
deletes the files there before it writes `state.json`. Once it attaches,
it shows the held messages as pending rows and writes them one at a time,
in the order they were sent. The host applies them once Claude Code
answers `initialize`, in name order, which is send order. When the pane
does not attach, because the install or the start failed, it puts the
held texts back in the box, in order, and holds nothing after that.

### The command list

A session pane takes its command list from the session's own Claude Code.
Until that list arrives, a local session pane offers the config folders'
list, marked as not confirmed.

- Two sources give the list. One is `init.json` `commands`, which the mod
  reads as "Attach" says: locally with `readTextFile`, remotely through
  `tail --with-init`. The other is an `sdk` line whose `msg` has `type:
  "system"` and `subtype: "commands_changed"`. Its `commands` holds the
  whole new list, in the same entry form as `init.json`: `name`,
  `description`, `argumentHint`, `builtin`, `aliases`, and on some
  entries `hostLineRunsOwn` or `plugin`. On 2026-12-01, with Claude Code
  2.1.332 on macOS, two `commands_changed` lines came right after the
  `initialize` line, as plugins loaded.
- Each `commands_changed` replaces the list. A `commands_changed` read in
  this run wins over `init.json` until the run ends, because the mod can
  read `init.json` after a later `commands_changed` line: at attach it reads
  the log before `init.json`. A new run empties the list. `history` lines
  never change it.
- Until the run has a list, a local session pane lists what the terminal
  path reads from the config folders, with `state.json` `cwd` as the
  project folder, and marks each entry as not confirmed. A built-in that
  does not run in the chat, as the next bullets say, is marked **Terminal
  only** instead. It reads the folders when the pane attaches, and again
  each time the list opens. A send made before the first read ends waits
  for that read, so a disk entry can let its name through. A
  read that ends after the session's list arrived is dropped, and the
  session's list replaces the disk list entirely. A new run, and an
  `init.json` whose `commands` is not an array, leave the pane with its
  disk list until the session's list arrives. A remote session pane has no
  disk list: typing a slash word shows that the session's commands are
  loading, and lists no command. Esc closes that loading row. A local
  pane never shows it.
- A `commands` value that is not an array changes nothing. An entry whose
  `name` is not a string free of white space and `/` is skipped, and the
  first entry of a name wins.
- After the session's own commands, the list adds each Claude Code
  built-in that the mod knows and the session lists under no name or
  alias, marked **Terminal only**, except `/exit` (below). These are
  commands such as `/plugin` and `/permissions`, which stream-json mode
  does not run. Picking one puts
  it in the box and shows a notice in the chat: run it in Claude Code in a
  terminal. Sending one, by name or alias, writes nothing to the inbox,
  keeps the text in the box and shows the same notice.
- Before the session's list arrives, the mod refuses a built-in in the
  same way unless the built-in runs in the chat or the disk list holds an
  entry of that name. A built-in runs in the chat when the initialize
  response in `slash.wire.jsonl` lists it by name or alias, such as
  `/compact` and `/model`. `BUILT_IN` in `commands.js` marks these
  `chat: true`. Such a built-in goes to the host as typed.
- A slash word that is neither in the session's list nor a known built-in,
  such as `/tmp is full`, goes to the host as typed.
- `/exit` and its alias `/quit`, with or without an argument, never go to
  Claude Code. The mod sends the `stop` command instead (see "Commands"),
  so the host ends with reason `stopped` and the pane shows the Ended bar.
  `BUILT_IN` in `commands.js` marks this built-in `ends: true`, and the list
  never marks it **Terminal only**. An ended or detached pane writes
  nothing, keeps the text in the box and says why. A `stop` that does not
  reach the host leaves the session running and says why, unless the host
  ended before the failure came back.
- The pane reads no `system/init` for commands. Its `slash_commands` holds
  names only, and it comes only at the start of a turn.

## The inbox

The mod gives the host commands as files in `in/`.

```json
{"protocol": 1, "id": "<uuid from the name>", "cmd": "user", "from": "<mod copy>", "at": 1795430400000, "text": "Run the tests.", "paths": [], "now": false}
```

- The file name is `<time>-<uuid>.json`, and `id` is the same `<uuid>`. A
  `.json` file whose name has another shape, or whose `id` differs from its
  name, gets `error: "bad-command"` and is renamed to `<name>.bad`.
- `from` names the mod copy that sent it, so a copy can tell its own acks.
  Each chat pane picks a random lowercase UUID when it opens, and uses it
  for every command it sends.
- Locally the mod writes the file with `writeTextFile(path, text, null)`.
  Remotely it calls `send` (below), which writes the file the same way.
- The host watches `in/` and applies files in name order, one at a time.
  It skips names that start with `.` or do not end in `.json`. It starts
  the watch once Claude Code answers `initialize`, and first applies the
  files written there since the run wrote `state.json`.
- A file that does not parse may be half written. The host tries it again
  every 200 ms. After 5 s it renames it to `<name>.bad` and writes an `ack`
  with `ok: false`, `error: "unreadable"`.
- After it applies a command, the host writes exactly one `ack` and then
  deletes the file. `stop` is the one command with no `ack`.
- The host applies each command `id` at most once. It keeps the ids and
  `ack` replies of the last 256 commands it applied. A file whose `id` is
  among them is not applied again: the host writes an `ack` with the first
  reply and deletes the file. So a command that `send` writes twice under
  two names reaches Claude Code once.
- A command whose `protocol` is not the host's own gets `error:
  "protocol"`, except `stop`, whose shape never changes.
- A command with an unknown `cmd`, a missing field, or a field of the wrong
  type gets `error: "bad-command"` and changes nothing.

### Commands

| `cmd` | Fields | `ack.result` when ok |
|---|---|---|
| `user` | `text` string, `paths` list of strings, `now` boolean | `{state: "sent"}` or `{state: "queued"}` |
| `edit` | `qid` UUID, `text` string, `paths` list of strings | `{}` |
| `unqueue` | `qid` UUID | `{state: "removed"}` or `{state: "withdrawn"}` |
| `send_now` | `qid` UUID | `{state: "sent"}` |
| `bang` | `command` string | `{state: "running"}` or `{state: "waiting"}` |
| `answer` | see the next table | `{}` |
| `interrupt` | none | `{still_queued}` from Claude Code |
| `set_model` | `model`, a string or null | `{model}` from Claude Code |
| `set_permission_mode` | `mode` | `{mode}` from Claude Code |
| `set_effort` | `effort`: `low`, `medium`, `high`, `xhigh`, `max` or null | `{effort}`, the level it applied |
| `set_max_thinking_tokens` | `tokens`, a number or null | `{}` |
| `stop` | none | none, see below |

The fields of `answer`:

| Field | Type | When |
|---|---|---|
| `request_id` | string | Always |
| `behavior` | `"allow"` or `"deny"` | Always for a permission, and for a question's cancel |
| `always` | boolean, false when absent | A permission allow only |
| `message` | string of at most 8 KiB, optional | A deny only |
| `interrupt` | boolean, false when absent | A deny only |
| `answers` | object of question text to answer string | A question's answer, with no `behavior` |
| `annotations` | object of question text to `{notes?: string, preview?: string}`, optional | A question's answer only |

Errors any command can get: `protocol`, `bad-command`, `unreadable`, and
`ended` after the host has begun to exit.

**`user`** sends a message.

- `text` is the message. `paths` lists absolute paths of attached files on
  the host's machine. Each path starts with `/` and holds no control
  character, or the ack is `bad-command`.
- The host appends the paths to the text, as `attach.js` `withPaths` does
  for a terminal drop: the text with trailing white space removed, then
  each path, joined by single spaces. A path that holds white space or `"`
  goes in double quotes, with each `"` and `\` in it escaped by a `\`.
- Each path must exist on the host's machine, or the ack is `error:
  "missing-path"` with the missing paths in `paths`, and nothing is sent.
- Text over **message** gets `error: "too-long"`.
- When `now` is true, the host sends it at once and alone, even mid-turn:
  `state: "sent"`.
- When `session_state` is `idle`, the host sends every held item
  and then this message, as one message: `state: "sent"`. It clears
  `paused`.
- Otherwise the host holds it in the queue: `state: "queued"`. It clears
  `paused`.
- Before any of these, the host checks **pending**: the held items plus
  the items of every message it has sent and not seen `taken` or
  `withdrawn` for, with this message added. When that would pass
  **pending**, in items or in text, the ack is `error: "queue-full"`, and
  nothing is sent or queued. This holds for `now: true` and for a message
  sent at idle too, because each can come back to the queue after an
  interrupt.
- The command's `id` becomes the item's `qid`.

**`edit`** replaces the text and paths of a held item, with the same
checks as `user`, `queue-full` included, counting its new text in place of
its old. An item that has
left the queue gets `error: "already-sent"`. An unknown `qid` gets
`error: "unknown-qid"`.

**`unqueue`** cancels an item.

- A held item leaves the queue: `state: "removed"`.
- A sent item not yet taken: the host calls the SDK's
  `cancel_async_message` with the message's `uuid`. If Claude Code drops it,
  the host writes `withdrawn` and acks `state: "withdrawn"`. The `!`
  results the message carried go back to the held context, as "`!` lines"
  says. If Claude Code
  has already taken it, the ack is `error: "already-taken"`.
- A taken item gets `error: "already-taken"`. An unknown `qid` gets
  `error: "unknown-qid"`.

**`send_now`** takes a held item out of the queue and sends it at once,
even mid-turn.

**`bang`** runs a `!` line (see "`!` lines"). `command` is the line without
its `!`. A command over **bang command** gets `error: "too-long"`. While
another `!` line runs, it waits: `state: "waiting"`.

**`answer`** answers a request (see "Permissions and questions").

- `answer` for a request that already has an answer gets `error:
  "already-answered"`. For a cancelled request it gets `error: "withdrawn"`.
  For an id the host never saw it gets `error: "unknown-request"`.
- A malformed answer gets `error: "bad-answer"`, and the request stays open.

**`interrupt`** calls the SDK's `interrupt()`, and stops a running `!`
line. It sets the queue's `paused`.

**`set_model`**, **`set_permission_mode`** and **`set_max_thinking_tokens`**
call the SDK's methods of the same names. **`set_effort`** calls the SDK's
`applyFlagSettings({effortLevel})` with its `effort`, which Claude Code
applies from the next message. Null sets the model's default effort. On an
ok answer the host sets `state.json` `effort` to it. Claude Code's own error
becomes `error: "claude"` with its text in `message`, and changes nothing.

SDK 0.3.332 marks `setMaxThinkingTokens` deprecated, and every model in the
recorded initialize response reports `supportsAdaptiveThinking: true`,
which follows effort rather than a budget. The host still accepts
`set_max_thinking_tokens`, so protocol 1 loses no command, but the mod no
longer sends it.

**`stop`** ends the host as "Exit" describes. Its shape is frozen for every
protocol version: `{"cmd": "stop", "id": "…"}`, with every other field
ignored. It writes no `ack`. The `exit` line is its answer. A session pane
sends it when you send `/exit` or `/quit`.

## How things flow

### A user message

1. The mod shows the message at once, as a sending row, and writes `user`.
2. The host acks `sent` or `queued`. A queued row shows as Queued, with
   Edit, Cancel and Send now.
3. When the host sends the message, it writes `sent`. It sends an
   `SDKUserMessage` with its own `uuid`, the `!` context first (below), then
   the text, and `session_id: ""`.
4. Claude Code replays the message as an `sdk` user line with `isReplay:
   true`. The host matches the replay to its message by `uuid`, or, when the
   replay carries another `uuid`, by text in send order. Then it writes
   `taken`.
5. The mod draws the user row from the replay and drops its sending or
   queued row on `taken`.

How the mod keeps its rows of messages not yet taken, its pending rows:

- Before it writes, the mod checks the limits it can check itself: text
  over **message**, measured escaped, a `!` command over **bang
  command**, or an empty `!` line, and its own pending rows plus the new
  one over **pending**. Any of these refuses the message at once: nothing
  is written, and the text stays in the box. The host's own checks still
  apply.
- A pending row is keyed by the command's `id`, which is the item's
  `qid`. It shows the text with its paths appended, as the host sends it.
- An `ack` of a row still sending sets it to `queued`, `sent`, `running`
  or `waiting`, as its `result.state` says. An `ack` with `ok: false`
  marks it refused, with the error code and any missing `paths`. An `ack`
  that comes after a `sent` line changes nothing.
- A `queue` line sets every item it lists to queued, and adds a row for an
  item this pane did not send, such as one from another pane. A queued
  row the line no longer lists stays until the next line. If that line is
  a `sent` that lists it, the row becomes sent. Any other line removes it,
  as after an `unqueue`. The host writes `sent` right after the `queue`
  line that sends an item, so a sent row never leaves the chat early.
- `sent` sets its rows to sent, and `taken` removes them.
- `withdrawn` marks its rows withdrawn, or sets them back to queued when
  `requeued` is true. A late `taken` still removes a withdrawn row.
- A send the mod could not deliver marks its row refused, with the reason.
  A later line from the host about that row wins over the mark.
- When the host ends, every row still sending is marked refused with
  `ended`. When the host's folder is gone, they are marked refused with
  `no-host`.
- Refused and withdrawn rows stay in the chat with their text, so no
  message is lost without a sign. They count against **pending** in the
  mod's own memory, and the oldest of them go first when a new row would
  pass it. Rows still pending never go that way.
- At attach, the first `state.json` draws the queue from `state.queue`,
  with its `paused`, and the running `!` line from `state.bangs`. The log
  lines read after it then bring the rows up to date.
- When the mod attaches again, it drops every pending row but the ones
  still sending and the marked ones, and draws the queue again from the
  next `state.json`.

A message sent mid-turn waits in Claude Code until the running tool
returns, then joins the same turn (`midturn.wire.jsonl:32` to `:36`). So
`sent` mid-turn can come long before `taken`.

### Queued messages (D7)

- The host, not Claude Code, holds the queue. Edit and Cancel work until an
  item is sent.
- When `session_state` becomes `idle`, and the queue holds items and is not
  paused, the host sends every held item as one message, in queue order,
  with the texts joined by a blank line. `sent.qids` lists them all.
- While a request is open the session is `requires_action`, so the queue
  waits.
- An interrupt pauses the queue, so a stopped turn does not start the next
  message by itself. The queue goes out again with the next `user` command,
  after the held items, or with Send now.
- Send now sends one item at once, mid-turn. Claude Code then holds it until
  the running tool returns, as above.
- When the host ends, `exit.unsent` lists the held items.

### `!` lines (D8)

Claude Code has no shell escape in stream-json: a `!` line goes to the model
as text and costs a model turn (`bang.wire.jsonl:3`, `:8`). So the mod
never sends a line that starts with `!` as `user`. It sends `bang`, with
the line after its `!` as `command`, and any attached paths appended. Each
path goes in single quotes, with each `'` in it written as `'\''`, so the
shell takes it as one word, and `;`, `$()`, backticks and `|` in a file
name stay plain text.

The mod shows the line at once as a pending row, which the `ack` sets to
running or waiting, and the `bang` line to running. When `bang_result`
comes, the mod drops the pending row and draws one row from the `bang`
line's command and the result's `stdout` and `stderr`. A pane that
attached while the line ran never read its `bang` line, so the mod takes
the command from the `bangs` of `state.json` instead. A replayed user
message whose text blocks start with `<bash-input>` ahead of its own text
carries `!` results that already show as rows, so the mod leaves those
blocks out of the replay's row.

1. The host writes `bang` and runs the command with `$SHELL -c`, or `/bin/sh
   -c` when `$SHELL` is unset, in the session's working folder, with the
   child environment.
2. It keeps the last **bang output** of stdout and of stderr, and kills the
   command after **bang time**.
3. It writes `bang_result`. The mod shows the command and its output as one
   row.
4. The host holds the result as context and raises `pending_context`. The
   next message it sends to Claude Code starts with one text block per held
   result, in the form Claude Code's own `!` mode writes to the transcript:
   `<bash-input>git status</bash-input>`, then
   `<bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>`. `sent.context`
   counts them, and `pending_context` goes back to 0. This form is taken
   from the transcripts that `transcript.js` already reads. Whether Claude
   Code's own `!` mode writes it as one block or several, and whether the
   model reads it the same way inside a user message, is not measured (see
   "Not yet measured").
5. The host keeps the results a message carried until the message is
   `taken`. If the message is `withdrawn` instead, by `unqueue` or after an
   interrupt, its results go back to the held context, ahead of any newer
   ones, in their old order, and `pending_context` rises by their count.
   So they reach Claude with the next message sent. If a replay of that
   message comes after all, the host writes `taken` and removes those
   results from the held context again.
6. A `!` line needs no idle session, and it starts no turn. If no message
   follows before the host ends, the context is not sent.

### Permissions and questions

Claude Code asks through `can_use_tool`. The SDK calls the host's
`canUseTool(toolName, input, options)`. The host:

1. Writes `request`, adds it to `state.json` `requests`, and sets the
   status to blocked.
2. Waits for the first valid `answer` with that `request_id`, or for the
   SDK's abort signal.
3. On an answer, writes `answered`, removes the request from `requests`, and
   returns the decision to the SDK. Claude Code echoes the decision, and the
   host logs that echo as an ordinary `sdk` line, if the SDK passes it on.
4. On the abort signal, writes `cancelled` and removes the request.

A request stays open until it is answered or withdrawn. The host sets no
time limit on it. While any request is open, `state.json` `session_state`
is `requires_action`. When the last one closes, it goes back to `running`
(see "`state.json`").

The first answer per `request_id` wins. Several mod copies can show the
same card, and a copy can answer from a stale view after a reattach. Every
later answer gets `already-answered`, and no copy ever sends a second
decision to Claude Code.

The host builds each decision itself from the `answer` fields and the
request it holds. The mod never sends `updatedInput` or
`updatedPermissions`.

| `answer` fields | Decision the host returns |
|---|---|
| `behavior: "allow"` | `{behavior: "allow", updatedInput: <the request's input>}` |
| `behavior: "allow", always: true` | The same, plus `updatedPermissions` (below) |
| `behavior: "deny", message?` | `{behavior: "deny", message}` |
| `behavior: "deny", message?, interrupt: true` | `{behavior: "deny", message, interrupt: true}` |
| `answers`, `annotations?` (questions only) | `{behavior: "allow", updatedInput: {questions, answers, annotations}}` |

- A deny with no `message`, or with an empty one, gets the message `The
  user denied this in agent chat.`
- A deny with a note gets the message `The user denied this in agent
  chat, with this note: <note>`, so Claude knows the user wrote the note.
  Claude Code passes the message to Claude as the tool result, word for
  word, and a bare note such as `not allowed` reads like a rule or a hook.
- Deny with `interrupt: true` ends the turn: Claude Code writes `[Request
  interrupted by user for tool use]` and a `result` with `terminal_reason:
  "aborted_tools"` (`denyinterrupt.wire.jsonl:37` to `:39`).
- A permission answer with `answers`, a question answer with `always`, and
  a question allow without `answers` each get `bad-answer`.

**Always allow (D12)** means the user is never asked again for that rule in
that project, the way Claude Code's own "don't ask again" works.

- The host takes every suggestion in the request with `type: "addRules"` and
  `behavior: "allow"`, sets each one's `destination` to `localSettings`, and
  returns them as `updatedPermissions`. Claude Code then writes the rules to
  `<project>/.claude/settings.local.json` (`always-allow.settings.local.json`).
- A rule is what Claude Code suggests, such as the exact command
  `Bash(touch always.txt)`, not a prefix. A compound command gets a rule for
  the part that needs asking.
- A request with no such suggestion gets `error: "no-rule"` for `always:
  true`. The mod shows Always allow only when the request has one.
- `answered.rules` lists the rules as `Tool(content)` strings, or `Tool`
  when a rule has no content, so the mod can show what was saved. A rule
  that is not an object with a string `toolName` and an optional string
  `ruleContent`, such as `null` or `{}`, is listed as its JSON, and a
  `rules` value that is not a list is listed as one JSON entry. A
  suggestion with no `rules` key lists nothing. A
  malformed rule never stops the answer: the request is still answered,
  closed and resolved.

**Questions** (`tool_name` `AskUserQuestion`) have no suggestions,
description or blocked path.

- `answers` maps each question's exact text to its answer. A single choice
  is the option's label. A multi-select joins labels with `, `. Free text is
  the text itself.
- Every question in the request must have a non-empty answer. Extra or
  missing keys get `bad-answer`.
- `annotations`, when given, maps question text to `{notes?, preview?}`.
- Cancelling a question is a `deny`.

**The question card.** A session pane draws each open question as a card
that shows every option with its description and preview, tabs and a
review step for several questions, multi-select, and an own answer for
every question. A multi-select answer
joins the picked labels and the own answer with `, `.

- **Send answer** or **Submit answers** writes `{cmd: "answer",
  request_id, answers}` through the outbox's `deliver`, with no
  `behavior`. **Cancel question** writes `{cmd: "answer", request_id,
  behavior: "deny"}`.
- The card shows that it is sending until the host closes the request.
  The `answered` line with this pane's command id in `by` closes it with
  no note. The chat's own row for the `AskUserQuestion` call then shows
  again.
- The pane keeps the ids of the answer commands it sent until each one is
  acked or its request closes, across a reread of the same run, such as
  after a `gap`. So after the reread the card shows again as sending, and
  the `answered` line for its command still closes it with no note. A new
  `run` or the end of the host drops those ids. A remote send stops trying
  once its id is dropped.
- When the host ends, its folder is gone, its protocol does not match, or
  `tail` refuses the pane, every card closes, and a card's Send writes
  nothing.
- An `answered` line with another `by`, or an `already-answered` ack,
  closes the card and says that another chat pane answered first. A
  `cancelled` line, or a `withdrawn` ack, closes it and says that Claude
  withdrew the question, or that the host ended. An `unknown-request` ack
  closes it too.
- Any other refused ack, such as `bad-answer`, and a command file the pane
  cannot write or send, keep the card open with the reason, and Send can
  try again.
- A sub-agent's question names the agent from `agent_id`: its type and
  task, as the agents strip shows them. A sub-agent that neither
  `state.tasks` nor a `task_started` line has named shows as a sub-agent
  with no name.
- The message box keeps working while a card is open: a message, a `!`
  line or a command goes out as usual. A drop or a pick attaches to the
  box, never to the card.
- The card machinery takes every request kind. An approval card uses the
  same store, sending state, closes and notes.

**The approval card.** A session pane draws each open `permission` request
as an approval card, from a `request` line, from `state.json` `requests` at
attach, and from a stub once its line is read by `seq`.

- The card names the tool, and the sub-agent from `agent_id` as a
  question card does. It shows the input in bounded form: a `Bash`
  command and its description, the file path of `Edit`, `MultiEdit` and
  `Write`, an edit's `old_string` and `new_string` as removed and added
  lines, and a `Write`'s content as added lines. After those lines it
  shows every other input field as `key: value`, such as a `Bash`
  `dangerouslyDisableSandbox`, because Allow sends the whole input back as
  `updatedInput`. Any other tool shows each input field that way. The pane
  keeps at most 40 lines, 2000 characters a line and 6000 characters in
  all, never splits a character, and says when it cut.
- **Allow once** writes `{cmd: "answer", request_id, behavior: "allow"}`.
- **Always allow** writes `{cmd: "answer", request_id, behavior: "allow",
  always: true}`. The host builds `updatedPermissions` from the request's
  suggestions, as "Always allow (D12)" says. The card offers it only when
  the request has a suggestion with `type: "addRules"` and `behavior:
  "allow"`, the same test the host makes, and names the rules it saves:
  `toolName(ruleContent)`, or `toolName` alone. A rule it cannot read that
  way, such as `null` or `{}`, shows as raw JSON, as `answered.rules`
  lists it, and a suggestion with no `rules` key names no rule. A rule over 2000
  characters is cut and ends in `…`. The card names at most 10 rules and
  counts the rest.
- **Deny** writes `{cmd: "answer", request_id, behavior: "deny"}`, with the
  note typed on the card, trimmed, as `message` when it is not empty.
  **Deny and stop** adds `interrupt: true`. A note over 8 KiB after the
  trim sends nothing and says why on the card, until the note is short
  enough. Claude gets the note framed as the user's, or the host's
  default message when there is no note.
- A stub not yet read, and a dropped line, show no input and offer no
  Always allow, because the pane cannot see the suggestions. They still
  offer Allow once and both denies. A `cut` list under `input` leaves the
  card readable, because the bound cuts shorter than the cut rule.
- A refused ack, such as `no-rule` or `bad-answer`, keeps the card open
  with the reason, and the card can answer again.
- The card takes no drop and no attachment, and the message box keeps
  working while it is open.

### Sub-agents

Every message a sub-agent produces carries `parent_tool_use_id`, the
`tool_use_id` of its Agent call, and `agent_id`, its `task_id`
(`subagent.wire.jsonl:84`, `:88`, `:96`). The mod nests these rows under the
Agent row. The sub-agent's report arrives as `task_notification.summary`
and as the Agent call's own `tool_result`, which has `parent_tool_use_id:
null`.

A sub-agent's permission request is an ordinary request naming the
sub-agent's own `tool_use_id`. The host fills `request.agent_id` and
`request.parent_tool_use_id`:

- `agent_id` from `agentID` in the SDK's `canUseTool` options, which the
  SDK copies from the request's `agent_id`.
- Otherwise, and for `parent_tool_use_id` always, from the `assistant`
  line whose `tool_use` block has that `tool_use_id`. That line always
  comes before the request
  (`subagent.wire.jsonl:88`, `:90`), so the host keeps a map of
  `tool_use_id` to `{agent_id, parent_tool_use_id}` for the open turn.

### Interrupt

`interrupt` answers at once. Claude Code then writes the partial text so
far as an `assistant` line, `[Request interrupted by user]`,
`message_stop` with `abandoned_blocks`, and a `result` with
`terminal_reason: "aborted_streaming"` (`interrupt.wire.jsonl:73` to `:81`).
Open requests are withdrawn. The process stays up, and the next message
starts a normal turn.

A message sent mid-turn, by Send now or `now: true`, can still be waiting
in Claude Code when the interrupt comes. The interrupt's answer lists the
messages Claude Code still holds, in `still_queued`, as the `uuid`s the
host gave them. For each message the host has sent and not seen `taken`
for:

- If `still_queued` names its `uuid`, Claude Code keeps it. It stays sent,
  and the host writes `taken` when its replay comes, normally at the start
  of the next turn.
- If not, and no replay of it has come by the interrupt's `result`, the
  host writes `withdrawn` with `requeued: true` and puts its items back at
  the head of the queue. The queue is paused, so they wait for the user.
  The `!` results it carried go back to the held context, as "`!` lines"
  says. If its replay comes later after all, the host writes `taken` and
  removes its items from the queue and its `!` results from the held
  context again.
- Returned items always fit. **pending** already counted them while they
  were sent and not taken, so the queue they return to stays within
  **pending**.

The recording shows only `still_queued: []`, so the form of a non-empty
list is not measured (see "Not yet measured").

A session pane offers **Stop** while `session_state` is `running` or
`requires_action` and the box holds no text and no file, and `x` does the
same. Stop writes
`{"cmd": "interrupt"}` with no other field, and sends no second one before
the first is acked. The ack ends the stop: a refused ack shows its error
and `message`, and an ok ack shows how many messages `still_queued` names.
The pane's pending rows show the rest: a message Claude Code keeps stays
sent, and one the host writes `withdrawn` with `requeued: true` shows as
queued, paused. After the host ends, Stop and `x` write nothing, and the
pane says the session has ended.

### Model, mode and effort

`set_model` and `set_permission_mode` act from the next turn. That turn's
`system/init` carries the new model and mode (`controls.wire.jsonl:31`,
`:60`). `set_model` also makes Claude Code replay a
`<local-command-stdout>Set model to …</local-command-stdout>` user line.
Neither writes user settings. A slash command is a `user` message with its
text.

A session pane shows the model, the permission mode and the effort above
its message box, and changes each through its command:

- The model is `state.json` `model`. The pane names it by the `init.json`
  `models` entry whose `value` is that id, else whose `resolvedModel` is,
  else by the id. After an ok `set_model` ack, while `model` still equals
  the ack's `result.model`, it names the entry the pane picked, so a pick of
  `opus` shows as `opus` and not as `default`, which resolves to the same
  id. The list offers every `init.json` `models` entry, and a pick sends
  `set_model` with the entry's `value`.
- The mode is `state.json` `permission_mode`, else `init.json`
  `current_permission_mode`, else `default`. The list offers the six modes
  `run` takes, and a pick sends `set_permission_mode` with that mode. A pick
  of `bypassPermissions` or `dontAsk` first shows a confirmation, and only
  its confirm sends the command. Cancel sends nothing, and so does opening
  a list. Every other mode goes out on one click.
- The effort is `state.json` `effort`: a level, or null for the model's
  default. A host without the field, or a value that is not a level, shows
  no effort. The list offers null and the levels in `supportedEffortLevels`
  of the current model's `init.json` `models` entry, in the order low,
  medium, high, xhigh, max. A model whose entry has `supportsEffort: false`,
  lists no levels, or is not in `init.json` offers none. While `state.json`
  names no model, such as before the first turn, the list offers null and
  the levels that every `init.json` `models` entry lists, because each of
  them is valid whichever model runs. When some entry lists none, or
  `init.json` has no models, it offers none. A pick sends `set_effort` with
  that level or null.
- The shown value follows `state.json`, never the pick alone, so every pane
  on the session shows the same value, and a pane that attaches later shows
  it at once. A refused ack shows its `error` and `message`. While the same
  command is unacked, the pane sends no other pick of it. A new run forgets
  the pane's picks, its unacked commands and an open confirmation. When the
  host ends, the pane forgets its unacked commands and drops an open
  confirmation, and an ack that comes after that changes nothing.
- Until Claude Code has started in this run, by `init.json` or an
  `initialize` line, the three buttons are off, open no list, and the row
  says that they work once Claude Code has started. A new run turns them
  off again until then. After the host ends they are off, with no such
  line.

## Subcommands

The short subcommands run with `node <root>/host/<version>/host.mjs`. Each
prints one JSON object on stdout and exits.

`exec` runs no shell, so nothing expands a `~` in its arguments. The path
to `host.mjs` that the mod passes to `exec` is therefore absolute, or
relative to the home folder, where `exec` starts, such as
`.config/herdr-app/agent-chat/host/1.0.0/host.mjs`. It never starts with
`~/`.

### `send`

```
node host.mjs send --id <id> <json> [<json> …]
```

- `--id <id>` comes first. Every argument after it is a piece of one JSON
  text. `send` joins the pieces in order with nothing between them, so the
  split may fall anywhere, even inside a string or a number.
- The mod passes the command's JSON text as one argument when it is at
  most **argument** in UTF-8. Otherwise it splits the text into pieces of
  at most **argument** each, only at character boundaries, so no piece
  ends inside a UTF-8 sequence or a UTF-16 surrogate pair.
- `send` checks that the joined text is a JSON object with a `cmd`, and
  that its `id`, when present, is a lowercase UUID. It adds `id` (a new
  random UUID), `at` and `protocol` when they are missing, and writes
  `in/<time>-<uuid>.json`, with the command's `id` as `<uuid>`, through a
  temporary name and a rename.
- It prints `{"ok": true, "id": "<command id>"}` and exits with 0. The `ack` comes
  through `tail`.
- The mod runs it with `exec('node', [<host.mjs>, 'send', '--id', <id>,
  <json>…], {on: <machine>, timeout: 30000})`. A reply of exit 0 with
  `ok: true` and the command's `id` delivers the command. Exit 2, 3 and
  4 mark the row refused with the error the table names, and any other
  reply marks it refused too. An `exec` that rejects or times out is a
  dropped link: the row stays sending, and the mod tries the same command
  again after 1, 2, 4, 8, 16, then every 30 s, while the pane is open.
- A try can write the file even though its reply never comes back. The
  next try then writes the same command again under a new `<time>`. The
  command keeps its `id`, so the host applies it once and only acks the
  second file (see The inbox).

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

It reads the log from `--from` and prints:

```json
{
  "protocol": 1,
  "run": 3,
  "from": 812,
  "next": 830,
  "gap": false,
  "lines": [],
  "live": null,
  "state": {},
  "alive": true,
  "init": null
}
```

- `--from` is a `seq` of at least 1, or `latest`. `--from 0` is a bad
  argument.
- `lines` holds the log lines with `seq` from `from` on, parsed, up to
  `--max-bytes` of line text, default and cap as **tail bytes**. It always
  holds at least one line when one exists, even a line longer than
  `--max-bytes`. A log line that is not a JSON object with a whole-number
  `seq` is skipped.
- `from` is where `lines` starts: `--from`, or the first `seq` of the
  oldest segment when `gap` is true. With `--from latest` it is `next`.
- `next` is the `seq` to pass as the next `--from`.
- `--from latest` returns no lines and `next` set to the newest `seq` plus
  1. The mod uses it to read `state` first.
- `gap` is true when `--from` is older than the oldest segment in `log/`.
  `tail` takes the oldest segment from the folder's listing, not from
  `state.json` `first_seq`. Then `lines` starts at that segment's first
  `seq`.
- `state` is `state.json` as it is now.
- `live` is `live.json` when its `rev` differs from `--live-rev`, else null.
- `init` is `init.json` with `--with-init`, else null. It is null too when
  `init.json` does not exist yet.
- `alive` is computed on the host's machine, so clocks of two machines are
  never compared. It is true only while `state.ended` is null and the lock
  is held, by the held-lock rule in "Starting a host".
- A reply holds at most **tail bytes** of lines plus one `state.json`, one
  `live.json` and, with `--with-init`, one `init.json`: 2.25 MiB, and
  1.5 MiB with the default **tail bytes**. The reply's own field names and
  separators come on top of that.
- The mod passes `--with-init` when it attaches, with `--from latest`, and
  on every `tail` after a reply whose `lines` held an `initialize` line,
  until a reply carries `init`. Locally the mod reads `init.json` again
  after it reads an `initialize` line.
- The mod passes `--live-rev` once it holds a `live.json`, and leaves out
  `--wait` with `--from latest` and once a reply shows the host dead (see
  "A dead host").
- `--wait` makes it a long-poll. Without `--wait`, or with `--wait 0`,
  `tail` prints at once. When nothing is new, `tail` waits up to `--wait`
  ms, at most **tail wait**, for a new line, a new `live` rev, a change of
  `state` other than `beat_at`, or a change of `alive`. After the first
  change, it waits **tail settle** more to batch, then prints. It watches
  the folder and also polls every 250 ms. With `--from latest` it
  long-polls too, and a new line shows as a new `next`, with `lines`
  still empty.
- The held-lock rule can wait 2 × **beat** to read the lock again. The
  first read of a reply may take that wait. During a long-poll, `tail`
  starts no such wait that would end after `--wait`, and keeps the
  `alive` of its first read instead. So a reply comes after at most
  `--wait` or 2 × **beat**, whichever is longer, plus **tail settle**.
  With the mod's 20 s that is well within its 30 s `exec` timeout.
- Each read during a long-poll reads `state.json` again. If it has become
  unreadable, `tail` ends with code 1. If it or the folder has gone,
  `tail` ends with code 3.
- `protocol` is the protocol of this `host.mjs`. When `state.json`'s
  `protocol` differs, it prints `{"protocol": 1, "mismatch": 2, "state":
  {…}}` with the folder's protocol in `mismatch`, and no lines.

A folder with no `state.json` holds no session yet: no host has reached
startup step 8 in it. `tail` treats it as no folder, with exit
code 3. Right after `hc run`, the launcher waits for `state.json` before it
reads this as "Session not found" (see "Attach"). A `state.json` that exists but cannot be read, does not parse, is
not a JSON object or passes **state** is a passing fault, such as a read
racing a disk error. `tail` prints `{"error": "unreadable"}` and exits with
code 1. This matches the mod's local reader, which shows "Session not
found" when `state.json` is missing at attach, and reads again at the next
**beat** when it is unreadable.

| Exit | Meaning |
|---|---|
| 0 | Printed a reply, including `alive: false` |
| 1 | `{"error": "unreadable"}`: `state.json` exists but cannot be read, or a log segment cannot be read or passes **segment**. The mod retries it as a dropped link |
| 2 | `{"error": "bad-arguments"}`, with the reason on stderr |
| 3 | `{"error": "no-host"}`: no `hosts/<id>/` folder, or one with no `state.json` |

The mod reads any exit code but 0, 2 and 3, and an `exec` that rejects or
times out, as a dropped link. It reads code 2 as a refusal and stops
following the session.

### `sessions`

```
node host.mjs sessions --cwd <folder>
```

Lists at most 20 Claude Code transcripts of the project at `<folder>`, for
Continue in chat and for resuming a past session. It goes through the
transcripts by file modification time, newest first, and a tie goes by
`session_id` in ascending order. It skips each automated session, by the
rule below, and stops once it has listed 20. So any number of newer
automated runs never pushes a person's session out of the list.

```json
{"sessions": [{"session_id": "…", "modified_at": 1795430400000, "bytes": 182311, "first_prompt": "Fix the flaky test in…", "title": "Flaky test fix", "host": "ended"}]}
```

A session is automated when its first prompt, the entry that
`first_prompt` comes from, shows that no person typed it. That is the case
when any of these holds:

- Its text, past leading white space, starts with `<scheduled-task`. Claude
  Desktop wraps each scheduled task's prompt this way. Claude Code 2.1.286
  and some older versions marked such a prompt as a person's, so the
  wrapper is the only mark that every scheduled run carries.
- It has `isSidechain` set to true.
- It carries `origin`, `promptSource` or `turnOrigin`, and neither
  `turnOrigin` is `human` nor `origin.kind` is `human`. Scheduled runs carry
  `turnOrigin` `scheduled`, and SDK and `-p` runs carry `sdk`. A value that
  the host does not know counts as automated too.

A prompt with none of the three fields is a person's: Claude Code writes
none for a slash command such as `/clear`, and versions older than the
fields wrote none at all. A transcript with no first prompt is listed too.
The first prompt alone decides, so a scheduled run that a person later
continued stays out.

A session that an agent-chat host ran is never automated, even though the
SDK marks its prompts `sdk`. It is one whose id names a host folder, or is
a host folder's `state.json` `session_id`, as for `host` below. A host
folder goes after **retention**, so a session that only ever ran in a
chat leaves the list 30 days after its host ended.

- `--cwd` is the only argument. It must be an absolute path with no
  control character.
- A transcript is a file `<session id>.jsonl` in the project's transcript
  folder, with a lowercase UUID as the session id. Other names, and
  folders such as a session's `subagents` folder, are not transcripts.
- `modified_at` is the file's modification time in whole milliseconds, and
  `bytes` is its size.
- `first_prompt` is the text of the first `user` entry that is not
  `isMeta` and holds text: the string content, or the `text` blocks joined
  with a line break. It is cut to 200 characters, counted as Unicode code
  points, so a cut never splits a surrogate pair. It is null when the
  transcript holds no such entry. `sessions` reads each transcript it goes
  through as a stream, and only up to that entry.
- `title` is the title Claude Code stored for the session: the last
  `custom-title` entry's `customTitle`, which `/rename` and Claude Desktop
  set, else the last `ai-title` entry's `aiTitle`. Each is trimmed, and an
  empty one counts as none. It is cut like `first_prompt`, and null with
  no such title.
  `sessions` reads it only from a listed transcript's last 64 KiB. Claude
  Code appends these entries again after each turn, so the latest one sits
  near the end of the file. A mod shows `title` when it is there, and
  otherwise the first prompt with its wrapper tags removed.
- `host` is `alive` or `ended` when a host folder's name is that id, or
  when a host folder's `state.json` `session_id` is that id, as after
  `/clear`. It is `alive` when that host's lock is held, by the held-lock
  rule in "Starting a host", and its `state.json` does not have `ended`
  set. Otherwise it is `ended`. A `state.json` that is missing, does not
  parse, is not a JSON object or passes **state** counts as one with
  `ended` null, so such a folder is `alive` while its lock is held: the
  lock says whether a host runs, as in `run`'s startup checks. Such a
  folder matches only by its name. When several host folders name the id,
  `alive` wins. With no such folder it is null.
- `sessions` checks the lock only of host folders that match a listed
  session, by name or by `state.json` `session_id`, so an old host folder
  of another session never makes it wait.
- A transcript that is gone by the time `sessions` stats or reads it, as
  when Claude Code or the user deletes it during the listing, is left out,
  and the listing goes on with the next older transcript.
- A project with no transcript folder prints `{"sessions": []}`.

The host finds the project's transcript folder the way Claude Code 2.1.333
and SDK 0.3.332 name it, in the `projects` folder of Claude Code's config
folder. That is `CLAUDE_CONFIG_DIR` when it is set and not empty, and
`~/.claude` otherwise. The host passes `CLAUDE_CONFIG_DIR` on to Claude
Code unchanged, so both read the same folder. The name of the project's
folder in it comes from `<folder>` this way:

1. It resolves `<folder>` to its real path, through symlinks, such as
   `/tmp` to `/private/tmp`. A path that does not exist stays as given.
2. On macOS it normalizes the path to Unicode NFC.
3. It replaces every UTF-16 code unit other than `A-Z`, `a-z` and `0-9`
   with `-`. So `/`, `.`, ` `, `_` and `é` each become one `-`, and a
   character outside the BMP becomes `--`.
4. A name longer than 200 characters keeps its first 200, then `-` and the
   path's hash in base 36: the absolute value of the 32-bit hash
   `h = (h << 5) - h + code unit` over the path's UTF-16 code units.

`test/fixtures/project-folders.json` records the rule. Its entries marked
`transcripts` are real folders that hold Claude Code transcripts, with the
`cwd` of their transcripts, for paths with `.` and spaces. Its entries
marked `sdk` are the folders the SDK's `listSessions({dir})` chose among
candidates, for `_`, punctuation, non-ASCII, NFD and paths past 200
characters. Its entries marked `code` are the names that the SDK's and
Claude Code 2.1.333's own naming functions give for paths of exactly 200
and 201 characters: the first keeps its name whole, the second gets the
hash. Folders under `~/.claude/projects/` that keep a `.` or a space
in their name hold only a `memory` folder, from other tools, and no
transcript.

The host does not use the SDK's `listSessions`. It cuts `firstPrompt` to
its own length, leaves `firstPrompt` out for sessions whose first prompt
is a scheduled task's prompt, and leaves some transcripts out. The SDK
also accepts, for a long path, a folder whose name has the same first 200
characters and `-` but another hash. The host reads only the exact name,
and Claude Code 2.1.333 writes it with the same hash as the SDK.

| Exit | stdout |
|---|---|
| 0 | `{"sessions": […]}` |
| 1 | `{"error": "unreadable"}`: the transcript folder, a transcript or the hosts folder cannot be read |
| 2 | `{"error": "bad-arguments"}`, with the reason on stderr |

### `version`

```
node host.mjs version
```

```json
{"protocol": 1, "version": "1.0.0", "sdk": "0.3.332", "node": "v24.1.0"}
```

It reads `version.json` next to `host.mjs` and checks that the SDK loads.
`protocol`, `version` and `sdk` come from `version.json`, so `sdk` is the
pin it carries, and `node` is the running Node's version.

| Exit | stdout |
|---|---|
| 0 | The version object |
| 2 | `{"error": "bad-arguments"}`, with the reason on stderr: `version` takes no argument |
| 4 | `{"error": "broken", "reason": "…"}`: the SDK cannot be loaded or `version.json` cannot be read |

## History

`--resume` does not replay old messages (`resume.wire.jsonl:3` to `:7`). So
at a resume the host replays the transcript itself, before the SDK starts.
History shows what Claude Code remembers: the live chain of the
conversation, not every entry in the file.

- The transcript is `<config>/projects/<folder>/<session id>.jsonl`.
  `<config>` and `<folder>` come from `CLAUDE_CONFIG_DIR` and the host's
  working folder by the rules in "`sessions`". The session id is the one
  the run resumes.
- The host reads the file twice, each time as a stream, line by line. A
  line that does not parse, or is not a JSON object, is passed over.
- The first read finds the live chain. For each entry with a `uuid`, the
  host keeps only that `uuid` and the entry's `parentUuid`. A
  `compact_boundary` is kept with no parent. The leaf is the newest entry
  of type `user` or `assistant` whose `isSidechain` is not true. From the
  leaf the host follows `parentUuid` back until a `compact_boundary`, a
  parent the file does not hold, or an entry it already visited. Those
  entries are the live chain. The host holds the `uuid` and `parentUuid`
  of every entry in the file until the second read ends.
- The live chain leaves out the turns a rewind abandoned, because Claude
  Code appends a rewound prompt with the `parentUuid` of the turn it
  replaces, so it rebuilds its context the same way.
- The second read writes one `history` line per entry on the live chain of
  type `user` or `assistant`, and per `system` entry of subtype
  `compact_boundary`, in file order, oldest first. So when the chain has a
  `compact_boundary`, it is the first entry. Other entries, such as
  `attachment` or `system/turn_duration`, are passed over.
- The host keeps the newest of those entries within **history** and counts
  the rest in `history_end.skipped`. Entries that are not on the live
  chain are not counted. It holds only the lines it keeps, plus the line
  it reads.
- Every `history` line passes the cut rule before the host measures it,
  with `seq` 501, the largest a `history` line can have. So a line counts
  at least at the size it is written, and it is cut or dropped the same
  way when it is written.
- With no transcript file, the host writes `history_end` with `count` 0
  and `skipped` 0. Claude Code then ends the run as `session-not-found`.
- A transcript that cannot be read, such as one the host may not open,
  writes a `notice` from `host` at level `warn`, then `history_end` with
  `count` 0 and `skipped` 0. The run goes on.
- A signal or a lost lock during the replay ends it at once. The host
  writes no more `history` lines and no `history_end`, does not start the
  SDK, and ends the run as "Exit" says. The inbox is not read until the
  initialize response, so a `stop` sent during the replay is applied after
  Claude Code starts.

A compaction can keep some entries from before its boundary in Claude
Code's context. The boundary's `compactMetadata.preservedMessages` lists
them. History does not replay them, because the chain walk stops at the
boundary.

The SDK's `getSessionMessages(sessionId, {dir})` is available in 0.3.332,
but the host does not use it. It was measured on real transcripts, and
`test/fixtures/session-messages.json` holds three scrubbed cases: a
compaction, tool results, and a rewind. Each message it returns has
`type`, `uuid`, `session_id`, `message`, `parent_tool_use_id`,
`parent_agent_id` and `timestamp`, and some `user` messages add `is_meta`,
`isCompactSummary`, `isQueuedCommand`, `origin` or `tool_result_meta`. Its
list follows the same live chain: on the rewound case it returns the same
entries as the host's history. But it:

- reads the whole transcript into memory, not as a stream;
- gives a `system` message no `subtype` and no `message`, even with
  `includeSystemMessages`, so a `compact_boundary` cannot be told apart
  from `turn_duration` or `informational`;
- leaves out `toolUseResult`;
- after a compaction, lists the boundary, the summary, and then the
  preserved entries from before the boundary. It also adds entries for
  queued messages that are not transcript entries.

The mod draws `history` lines with the same normalizer as `sdk` lines. A
history row is never live, and it has no request.

## Status in Herdr

The host reports its status on its own terminal (its stdout) with OSC 7501,
in the format Claude Code uses:

```
ESC ] 7501 ; state=<state>:app=agent-chat[:kind=<kind>][:title=<base64>][:msg=<base64>] ESC \
ESC ] 7501 ; state=clear ESC \
```

- Fields are joined with `:`, in this order. Fields joined with `;` are
  not read.
- `title` and `msg` are base64 of UTF-8. Herdr drops a plain-text `msg`.
  Before encoding, the host turns each run of white space into one space,
  trims the ends, and cuts a title to 192 characters and a message to 2048,
  as Claude Code does. A field that is empty after that is left out.
- `title` is the text, with its paths, of the first message with non-blank
  text that the host sends in this run. Until then it is the last part of
  the session's folder. A later message does not change it.
- `msg` is sent only with `state=blocked` and an open request. For a
  question it is the first question's text. For a permission request it is
  the tool's display name, then `: ` and the first of the input's
  `command`, the input's `file_path` and the request's `description` that
  is a non-blank string. With none of them it is the display name alone.
- Each report has no `id`, so it replaces the root record whole.

| From | Report |
|---|---|
| start, while `session_state` is `idle` | `state=idle` |
| `running` | `state=working` |
| `requires_action` with an open question | `state=blocked:kind=question` |
| `requires_action` with an open permission request | `state=blocked:kind=permission` |
| `requires_action` with no open request | `state=blocked` |
| `idle` | `state=idle` |
| any other `session_state` | no report |
| the run begins to end | `state=clear` |

The host checks the report each time `state.json` changes in memory, and
writes it only when it differs from the last report it wrote, `title` and
`msg` included. When a permission request and a question are open
together, `question` wins, and the oldest open request of the winning type
gives `msg`.

The run begins to end when its outcome is known: Claude Code exited or
failed, a `stop` command, the first signal, a host error, or a lost lock.
The host then writes `state=clear` once, before it ends Claude Code, and
writes no report after it. So no report shows the requests that the end
cancels. A host that a startup check refuses (codes 2, 3 and 4) writes no
report. A host killed with `SIGKILL` cannot clear its status.

The readable lines go to the same stdout, and the reports sit between them
with no line end of their own. A terminal shows the lines only.

Herdr's agent list shows the host's terminal only when the terminal has a
pane (the `herdr.space` and `herdr.tab` labels) or a parent in a tab.
The mod gives the host's terminal neither (see "The parts"), so the list
does not show it. The mod's own status strip reads `state.json` and does
not depend on this.

## Versions, install and update

### Two numbers

- **The protocol**, an integer, is this page's version. It goes up on any
  change a reader of the old version would get wrong: a removed or renamed
  field or kind, a changed meaning, or a new command an old host must not
  ignore. A new optional field or a new log kind keeps the protocol, because
  readers ignore what they do not know.
- **The host version**, such as `1.0.0`, goes up with every change to
  `host.mjs` or to the SDK it pins.

Both live in `mods/agent-chat/host/version.json`, which the mod reads and
the install copies next to `host.mjs`:

```json
{"protocol": 1, "version": "1.6.0", "sdk": "0.3.332"}
```

`sdk` is the exact SDK version the install pins. It repeats the pin in
`package.json`, and the two must match: the host takes `start.sdk` from
`version.json`, not from the installed SDK. Unit 10 kept the field. A test
checks that it equals the pin in `package.json` and the SDK version in
`package-lock.json`, so the two cannot drift apart unseen.

### Install on a machine (D5)

The mod installs the host on a machine on first use, and again when its
host version changes. Before it starts a host on a machine that it has not
confirmed ready, each caller, such as a chat or the Continue in chat
dialog, does these steps on its own:

1. It runs `node <root>/host/<version>/host.mjs version` through `exec`,
   with `on` for a remote machine, and the path to `host.mjs` absolute or
   home-relative (see "Subcommands"). If the output names its own protocol
   and host version, the host is ready, and the mod starts nothing.
2. Otherwise it runs the installer it carries,
   `mods/agent-chat/host/install.cjs`, as `exec('node', ['-e', <installer>,
   <root>, <part>, …], {on, timeout: 300000})`, because `exec` has no input
   stream. The mod reads the installer and four files from its own
   `host/` folder, `<appHome>/mods/agent-chat/host/`: `host.mjs`,
   `version.json`, `package.json`, which pins the SDK to the exact version,
   and `package-lock.json`, which pins the whole dependency tree. Each file
   goes as base64 of its bytes, split into parts. Each `<part>` is
   `<file>:<index>:<base64>`, with `<index>` counting from 0 per file, and
   is at most **argument**. The installer joins each file's parts in index
   order and decodes them. The mod holds no more than those files while it
   installs.
3. The installer:
   - Checks its arguments. It prints
     `{"ok": false, "error": "bad-arguments", "reason": "…"}` for any of
     these:
     - a root that is empty, holds a control character, has a `..`
       segment, or is not absolute after the `~/` expansion below
     - a part of another shape, or for a file other than the four
     - a file with no part, or a gap in its indexes
     - a `version.json`, `package.json` or `package-lock.json` that is not
       JSON
     - a `version.json` without an integer `protocol` and a `version` of
       the form `1.2.3`
   - Checks that its Node meets the `engines` range of each dependency in
     `package.json`, which is the SDK. The SDK is not installed yet, so it
     reads the range from that package's entry in `package-lock.json`:
     `node >=18.14.0` for SDK 0.3.332. It reads the comparators `>=`, `<=`,
     `>`, `<` and `=`, the `^` and `~` ranges, x-ranges such as `20.x`,
     `20` and `*`, comparators joined by spaces, and `||`. If the range is
     not met, it prints `{"ok": false, "error": "node-version"}` and writes
     nothing. A range that is missing or that it cannot read, such as a
     hyphen range, counts as not met. It then prints
     `{"ok": false, "error": "node-version", "reason": "…"}`, and the reason
     names the range.
   - Writes the four files into `<root>/host/.<version>-<random>/`, where
     `<random>` is 12 hex digits.
   - Runs `npm ci --omit=optional --ignore-scripts --no-audit --no-fund`
     there, with `npm` from `PATH` and a 240 s timeout, so npm installs
     exactly the tree in `package-lock.json`. The timeout ends npm before
     the mod's 300 s, so the installer still cleans up. `--ignore-scripts`
     runs no package's lifecycle script. The host needs none.
     The SDK's bundled Claude Code binary comes from optional per-platform
     packages (`@anthropic-ai/claude-agent-sdk-<platform>`), so this leaves
     it out (`stream-findings.md`, "Which claude runs"). An install made
     this way holds no platform package in `node_modules/@anthropic-ai/`.
   - Runs `host.mjs version` there. It must exit 0 and name the protocol
     and host version of `version.json`.
   - Renames the folder to `<root>/host/<version>/`. When that folder
     already exists, because another mod copy installed it first, it runs
     `host.mjs version` there the same way. If that passes, it deletes its
     own folder and uses that one. If not, it renames the broken folder to
     a new `.<version>-<random>/` name and renames its own into place. A
     rename keeps a folder's modification time, so the prune can delete a
     broken folder moved aside in the same run. Another installer can
     change the folder at any step, so after any rename that fails because
     the folder is gone or not empty, it checks the folder again, at most
     five times. It moves aside only the folder it checked itself: when the
     folder it moved is another one, it renames it back.
   - Prunes old versions. It keeps its own version folder, the two newest
     others by the `version` in their `version.json`, and every version a
     host still uses: the `version` in the `state.json` of each folder in
     `hosts/` whose lock is held, by the held-lock rule in "The lock". It
     counts that `version` only when the `pid` in `state.json` is the pid
     in `lock`. A host that just took the lock still has the last run's
     `state.json`, so such a host's version counts as unknown. It deletes
     the rest. It prunes only folders named like `1.2.3`, and a
     folder whose `version.json` it cannot read counts as the oldest. When
     a held host's version is unknown, it deletes no version folder in that
     run. It never touches another installer's
     `.<version>-<random>/` folder unless that folder's modification time
     is older than one hour, which means its installer died. A failed prune
     does not fail the install.
   - Prints `{"ok": true, "version": "1.0.0"}`.
4. The mod shows install progress in the chat, and on failure the reason,
   such as "Node is not installed on <machine>" when `exec` rejects, or the
   installer's `error`.

The installer expands a leading `~/` in `<root>` with the machine's home
folder, so the mod passes `~/.config/herdr-app/agent-chat` for a remote
machine, and `appHome()` + `/agent-chat` as an absolute path on this
computer. That expansion is the installer's own: `exec` expands nothing.
npm needs network access to the registry on that machine.

The installer prints one JSON object on stdout and exits:

| Exit | stdout |
|---|---|
| 0 | `{"ok": true, "version": "1.0.0"}` |
| 1 | `{"ok": false, "error": "bad-arguments", "reason": "…"}` |
| 1 | `{"ok": false, "error": "node-version"}` |
| 1 | `{"ok": false, "error": "node-version", "reason": "…"}`: the range cannot be read |
| 1 | `{"ok": false, "error": "npm", "reason": "…"}`: `npm` is missing, `npm ci` failed, or it passed 240 s. The reason is the end of npm's stderr when npm ran and failed, and the spawn error's message when `npm` is missing or passed 240 s |
| 1 | `{"ok": false, "error": "broken", "reason": "…"}`: the new folder's `host.mjs version` failed, or named another protocol or host version |
| 1 | `{"ok": false, "error": "failed", "reason": "…"}`: any other error, such as a folder it cannot write |

Each `reason` is at most its last 2 KiB. On every error the installer
deletes its own `.<version>-<random>/` folder.

Each caller has its own status, which its chat or dialog draws:

- `{"state": "checking"}` while step 1 runs.
- `{"state": "installing"}` while the installer runs.
- `{"state": "ready"}` when the host is ready.
- `{"state": "failed", "error": …, "reason": …}`. `error` is the
  installer's, or one of the mod's own: `no-node` when `exec` rejects at
  step 1, `no-reply` when `exec` rejects at step 2 or the installer prints
  no reply or another version, `unreadable` when the mod cannot read its
  own files, and `failed` for any other error in the check.

Callers never share a check. Each caller that asks for a machine the mod
has not confirmed ready runs step 1, and step 2 when it is needed, through
its own `exec`, even while another caller's check runs. Herdr cancels a
closed mod copy's pending calls, and their promises never settle, such as
those of a Continue in chat dialog closed with Esc. So a caller never waits
on a call that another caller or mod copy started. Two callers can then
install the same version at once. The installer allows that, because it
builds in its own temporary folder, renames it into place, and uses
another installer's good folder (step 3). Each call ends by itself while
its copy runs: `exec` stops step 1 after 30 s, its default, and step 2
after 300 s. A listener that throws does not stop its caller's check.

The mod
remembers a ready machine for as long as the mod copy runs, and a caller
that asks for it then runs no check. A failed check remembers nothing, and
it does not clear a ready machine that another caller confirmed. After a
failure, the next start on that machine checks again. A start that does not succeed
(see "Attach") makes the mod forget a ready machine too, because the host
folder may be gone, such as after another mod copy pruned the version. The
next start on that machine checks again. A resume start that its own
checks refuse, with `running`, `sessions` or `state`, ran no host, so the
mod keeps the ready machine then.

A running host keeps running from its own version folder after an update.
The mod talks to it as long as the protocol matches, and restarts it on
its own version once the chat is quiet (see "Restart of an older host").

### Mismatch

- The mod reads `protocol` from `state.json`, or `tail`'s `mismatch`.
- Same protocol, any host version: the mod talks to the host as usual. An
  older host version restarts on the mod's own (see "Restart of an older
  host").
- Another protocol: the mod stops reading the session and sends no
  command. The chat shows "This session runs an older host." in place of
  the rows, with no box and no Resume. Every host so far speaks protocol
  1, so no host of another protocol exists yet to restart. A Restart that
  sends `stop`, waits for `exit` and starts a host of the mod's own version
  with `--resume` is left for the first protocol change.
- A host refuses every command of another protocol but `stop`.

The host records the Claude Code version from the initialize response in
the `initialize` line. It compares that version with `claudeCodeVersion`
in the installed SDK's `package.json`, the Claude Code the SDK was built
for: `2.1.332` for SDK 0.3.332. The comparison goes number by number,
ignoring other characters. An older Claude Code gets a `notice` with
`level: "warn"` and `source: "host"`, right after the `initialize` line.
The host still runs it.

### Restart of an older host

An attached chat restarts a host whose `state.json` names an older host
version than the mod's own, so a session gets the current host without a
person's step. Herdr-chat does the same with the build identity in its
handshake. The restart works the same on this computer and on a remote
machine.

1. On each `state.json` the chat reads, it checks that the host is older
   and the chat is quiet. Older means that `version` is three numbers,
   such as `1.4.0`, below the mod's own `version.json` number by number.
   A missing or malformed `version` is never older, and neither is a newer
   one. The mod's own version comes from the installer's ready result.
2. Quiet means that a restart loses nothing. All of these must hold:
   - `ended` is null.
   - `session_state` is `idle`, so no turn runs.
   - `requests` is an empty list, so no permission or question is open.
   - `queue.items` is an empty list, so the host holds nothing to send.
   - `bangs` is an empty list, and `pending_context` is 0, so no `!` line
     runs and no `!` result waits for the next message.
   - `tasks` is an empty list, so no sub-agent or background task runs.
   - The chat's own outbox has no row that is sending, queued, sent or
     running, and no `set_model`, `set_permission_mode`, `set_effort` or
     `interrupt` of its own waits for its `ack`.

   A field that is missing or of another type counts as not quiet. The
   chat checks again on the next `state.json`, so an older host restarts
   at the first quiet one after its turn ends.
3. The chat sends `stop` through the inbox, locally as a file and
   remotely with `send` through `exec` on the machine, as any `stop`.
4. From the moment the chat decides to stop the host until the restart
   ends, it sends nothing. A message, a `!` line, `/exit` or a control
   pick is not sent, and its note says that the agent-chat host restarts
   on the current version. The text stays in the box.
5. When the host ends with reason `stopped`, the Ended bar reads "The
   agent-chat host stopped to restart on the current version." and the
   chat runs Resume by itself (see "Ended, with Resume"). Resume checks
   the install, starts a host of the mod's own version with `--resume`,
   through `hc run` with `--on` on a remote machine, and attaches again.
6. Each attach tries the restart once. When `stop` cannot be delivered,
   the chat stays on the older host and sends again as usual. When the
   host ends with another reason, or the session is missing, the chat
   shows that end as usual. When Resume fails, the Ended bar shows the
   failure and offers Resume.

Another mod copy that follows the same session can still write a command
between this chat's check and its `stop`. The host reads its inbox in name
order, so such a command can start a turn that the `stop` then ends. A
host of another protocol never restarts by itself: the mod cannot judge
quiet from a `state.json` it does not speak, so it shows the mismatch
state instead.

## Attach, reattach and the end of a host

### What the pane holds

A chat pane's props are `{session, machine}`: the session's `<id>` and the
space's machine name, or null for this computer. Props with `takeover`
instead mean a chat that takes a terminal's place (see "Chat, from a
terminal pane").

Continue in chat (D9) starts every chat that opens beside a terminal. It
names a session `<id>`: the picked session's id, or a new one for New
chat. It splits a chat pane to the right of the terminal's pane, with props
`{session: <id>, machine}`, and closes its own overlay only after the
split. The dialog and the pane run in different mod copies, which share no
memory. So before the split, the dialog hands the start over in the shared
value `agent-chat.start`, an object keyed by `<id>`:
`{"<id>": {"folder": <folder or null>, "at": <time>}}`. A start that
resumes a picked session adds `"resume": true` to its entry, with the
session's absolute folder. An entry whose `resume` is anything but absent
or `true`, or a resume entry with no absolute folder, is malformed.
It keeps the other entries that are still under **start hand-off** old, so two quick
launches each keep their own start, and drops the rest. When Herdr
refuses the split, the dialog removes its entry and shows a notice with
Herdr's own reason. When the split returns but no new chat pane shows in
Herdr's pane list within **split check**, it shows a notice too, but keeps
its entry until **start hand-off** runs out, so a pane that shows later
still starts its host.

When the pane opens, it takes the entry for its `<id>` out of
`agent-chat.start` in its first task, after the split that built it has
returned, and never during its own start: a pane changes no shared value
before Herdr has placed it. It takes the entry only when the entry is under **start hand-off** old and well
formed. A missing, older or malformed entry is no start. The pane then
does three things in order, and shows each step and any failure in the
chat:

1. It runs the install check for the machine (see "Install on a machine").
2. If it took a start for `<id>`, it starts the host with `hc run` and
   waits as "Attach" step 1 says. A resume start takes the old
   run's `run` from `state.json`, locally, or from `tail --from latest`,
   remotely, where `no-host` means none. At the same time it runs `sessions --cwd
   <folder>` on the same machine, and, remotely, finds the home folder.
   It starts nothing when the list names `<id>`
   with `host: "alive"`, fails or prints no list. A chat that "Chat, from a
   terminal pane" opens on the terminal's own labelled session runs no
   second list. Its own copy listed the
   sessions in step 5 there, during the wait for `/exit`, so that list does
   not see a host that started after it. The later check is the host's
   own: step 4 of "Startup, in order" refuses with code 3 when another
   host holds the session (`sessionTaken` in `host.mjs`). Otherwise it runs `hc run
   … -- node host.mjs run --id <id> --resume` in the entry's folder, and
   only a `state.json` whose `run` is greater than the old one counts as
   the start, as for Resume. A `state.json` that cannot be read, or a
   `tail` that fails, starts nothing, so an old run is never taken for the
   new one.
3. It attaches.

Once its split's chat pane shows in Herdr's pane list, the Continue in
chat dialog records the pane in the shared value
`agent-chat.hosted`, an object keyed by pane id:
`{"<pane>": {"session": <id>, "machine": <machine or null>}}`. A mod pane's
props do not name its pane, so this record is how the `agent-chat-pane`
header knows that a pane is a session chat pane and which session it shows.
Each write drops the entries of panes that Herdr no longer lists as
`agent-chat` panes, and malformed entries. A pane the record does not name
gets no Chat | Terminal switch.

A pane that took no start, such as a pane restored after a Herdr restart
or opened again later, only checks the install and attaches. It never
starts a second host for the same `<id>`, because the first pane removed
the entry.

### Attach

When a chat pane opens, and after any Herdr restart, the mod copy:

1. Reads `state.json` and `init.json`: locally with `readTextFile`,
   remotely with `tail --from latest --with-init`. With no folder, or no
   `state.json`, it shows "Session not found", with no box and no Resume,
   because the session's folder was recorded only in that `state.json`.
   There is one exception: right after this pane starts a host with `hc run`.
   A new host writes `state.json` only at startup step 8, and its sibling
   checks can take several seconds before that. So after `hc run`, the
   launcher (unit 10) checks for `state.json` again until it exists, `hc`
   reports that the host has exited, or **start wait** has passed. Only
   then does the mod attach. Locally it watches the `hosts` folder with
   `watchFolder` and reads `state.json` at each change, and at least every
   **beat**. When the watch cannot start, rejects or is released, it reads
   `state.json` every 250 ms instead. Remotely it calls `tail --from
   latest` again 250 ms after each answer. A host that exited first, or
   no `state.json` after **start wait**, shows as a failed start with the
   host's reason, not as "Session not found". In detail:
   - The launcher takes the terminal's `address` from `hc run`'s JSON
     reply. A reply that does not exit 0 or names no address is a failed
     start, with hc's error message or output as the reason.
   - Each check reads `state.json`, or for a remote machine runs `tail
     --from latest` with an `exec` timeout of 30 s or the time left before
     **start wait** ends, whichever is shorter. When it is missing, the launcher runs
     `hc get <address> --json`, at the first check and then at most once
     every **beat**. A `state` other than `live` means the host
     exited. The launcher then reads `state.json` once more, because a host
     can exit right after it writes it, such as at `claude-not-found`.
   - A host that exited with no `state.json` gives as its reason the last
     2048 characters of `hc read <address> --lines 20`, or none. An `hc
     get` that fails is not taken as an exit.
   - When **start wait** has passed, the launcher ends the host with
     `hc kill <address>`, so no host the chat gave up on runs on.
2. Picks the oldest segment such that it and every newer segment together
   hold at most **attach read**, from `state.segments`. It reads forward
   from that segment's first `seq`, one segment (locally) or one `tail`
   reply (remotely) at a time. It converts each line to rows and keeps only
   the newest **window**.
3. Draws open cards from `state.requests`, the queue from `state.queue`,
   running `!` lines from `state.bangs`, and the agents strip from
   `state.tasks`. These come from `state.json`, not from the log, so a
   card or a task that started before the read range still shows.
   The mod takes `state.requests` from the first `state.json` of a run
   only, and then follows `request`, `answered` and `cancelled` lines. A
   `request` line that the read range replays, whose `at` is before that
   `state.json`'s `beat_at` and whose id it does not list, was closed
   before the attach, so it opens no card. A line at the same `at` or later
   opens one, so a request is never hidden. At worst a request closed in
   the same millisecond shows as a card that closes at once. A stub in
   `state.requests` whose `seq` lies before the read range is read by its
   `seq`, as "`state.json`" says.
   The agents strip works the same way. The mod takes `state.tasks` from
   the first `state.json` of a run only, as one running row per task, and
   draws it before it reads the log. A row's task is the task's
   `description`, and its current step is `step`. It then follows the
   `task_*` lines (see "Sub-agents"). A `task_*` line whose `at` is before
   that `state.json`'s `beat_at` is a replay that `state.tasks` already
   holds, so it changes no row. A `task_*` line with no `at` cannot be
   placed, so it changes no row either. So a task that ended before the
   attach never shows, and the strip never blanks and fills again:
   - `task_started` adds a row, or replaces the row with that `task_id`.
     Its `at` is the start, and `spawn_depth` sets the indent.
   - `task_progress` sets the row's current step from `description`, and
     its tokens from `usage.total_tokens`.
   - `task_updated` whose `patch.status` is `completed`, `failed` or
     `killed`, and any `task_notification`, end the row. Only `completed`
     ends it as done, and the rest end it as failed. An ended row stays
     in the strip for a minute when done, and five minutes when failed.
   - A row's type is `subagent_type`, or `Bash` for a `local_bash` task,
     or else `task_type`.
   - The main agent's row comes from `session_state`. `running` shows it
     working. `requires_action` shows it waiting on the user when one of
     the open cards is its own, or when no card is open yet, and working
     otherwise. `idle` shows it done. Its time runs from the `at` of the
     last `system/init` line, and ends at the `at` of the last `result`
     line.
   - A card waits on the row of the agent that asked. That is the main
     agent's row for a card with no `agent_id` and no
     `parent_tool_use_id`. Otherwise it is the running task row whose
     `task_id` is the card's `agent_id`, or, when no row matches that, the
     one whose `tool_use_id` is its `parent_tool_use_id`. The strip's
     waiting count is the number of open cards. A row that waits with no
     card, such as the main agent's while `requires_action` has no card
     yet, is not in that count, and the heading lists it with the running
     rows.
   - When a reply or `state.json` shows another `run`, the rows stay until
     the new run's first `state.json` replaces them. When the host ends,
     the running rows go.
4. Follows the log:
   - Locally: `watchFolder(<root>/hosts/<id>)`. On each batch it reads the
     segment it is in again and converts only the text after the character
     offset it reached. When a newer segment exists, it finishes this one
     and moves on. It reads `live.json` and `state.json` when they are in
     the batch, or when the batch holds the folder itself.
   - Locally, a timer as well: Herdr lets all mods together have at most 64
     folders awaiting changes, and it may reclaim an idle watch. So every
     **beat** the mod reads `state.json`, whatever the watch reports. When
     its `segments` show a newer segment, or more bytes in the current one,
     than the mod has read, the mod reads the log as on a batch. While the
     session is `running`, the timer also reads `live.json`. The dead-host
     check runs on this timer.
   - Locally, a full reload whenever the watch starts again: it reads
     `state.json`, the segment it is in from its offset, `live.json`, and
     `init.json` when it waits for one, as on a batch that holds the folder.
     A watch starts again in three cases only: the first watch, a new watch
     after one that resolved with `[]` (it was cancelled or reclaimed), and
     a new watch after one that rejected, which the mod starts after one
     **beat**. The new watch the mod starts after a normal batch is not a
     restart and reloads nothing.
   - Remotely: a loop of `tail --from <next> --wait 20000 --live-rev
     <rev>` with an `exec` timeout of 30 s. `<next>` is the last `seq` read
     plus 1. `--with-init` and `--wait` follow the rules in "`tail`".

The mod keeps `run` and the last `seq` it read. When a reply or
`state.json` shows another `run`, it drops its rows and attaches again. When
`tail` reports `gap`, it does the same.

### A dropped link

When `exec` rejects or times out for a remote session, the mod shows
"Reconnecting" above the box and tries `tail` again from its last `seq`
plus 1 after 1, 2, 4, 8, 16, then every 30 s. The line goes at the first
reply. A dropped link alone never marks the session ended.
Rows already drawn stay. Commands the mod could not send stay as sending
rows and go out when the link is back.

### A dead host

The host is dead when any of these holds:

- The log has an `exit` line, or `state.ended` is set.
- Remotely, `tail` reports `alive: false`.
- Locally, `beat_at` is older than **stale** on two reads at least 5 s
  apart. The second read guards against a computer that just woke from
  sleep, whose host has not yet beaten.

A host that died without `exit`, such as at a core restart, a reboot, a
signal before Claude Code started, or a lost lock, leaves `state.ended` null. The mod treats it as
ended with reason `lost`.

The mod reads the log to its end before it takes `alive: false` or
`state.ended` as final, so no line the host wrote before it died goes
missing:

- Remotely, once a reply has `alive: false` or `state.ended` set, the mod
  leaves out `--wait` and calls `tail` again from its last `seq` plus 1. It
  ends the session at the first such reply whose `lines` is empty, or as
  soon as it has read an `exit` line.
- Locally, when `state.ended` is set, the mod reads every segment to its
  last whole line, or to the `exit` line, before it ends the session.

### Ended, with Resume (D6)

When the host is dead, the chat shows its rows and an Ended bar in place of
the composer, with the reason and **Resume**. Nothing resumes by itself,
but for the stop of an older host (see "Restart of an older host").
The box keeps its text, but nothing can be sent until a resume. An exit
with reason `session-not-found` shows the bar with no Resume, because a
resume would fail the same way. So that its unsent messages are not lost,
the bar lists each entry of `ended.unsent` as plain text you can select:
its text, cut to its first 500 characters, then its paths. The bar counts
them and says they were not sent. Nothing sends them, and nothing goes
into the box or the saved draft. A reopened pane draws the same list from
`state.ended` again.

In place of Resume, that bar offers **New chat**, which starts a new
session in the same folder and on the same machine, in the chat's place:

1. It finds the chat's pane: the pane in `props().pane` when Herdr lists it
   as an `agent-chat` pane, or else the one live `agent-chat` pane that
   `agent-chat.hosted` records for the chat's `<id>`. It needs the folder
   from `state.json` `cwd`, which must be absolute. With no pane, or with
   two such panes, or with no folder, it starts nothing and shows a notice.
2. It picks a new lowercase UUID and writes that session's saved draft and
   files: the unsent texts, then the box's text, and their paths. So the
   new chat starts with them in its box.
3. It starts the session as Continue in chat does. It writes the
   `agent-chat.start` offer `{folder: <folder>}`, runs `pane.split
   {direction: "right", pane: <chat pane>, mod: "agent-chat", props:
   {session: <new id>, machine}}`, and records the new pane in
   `agent-chat.hosted`. The new pane starts its host from the offer, as
   "What the pane holds" says. A split that Herdr refuses removes the offer and the saved
   draft and files, and shows a notice.
4. It runs `pane.swap {pane: <new pane>, target: <chat pane>}`, then
   `pane.close {pane: <chat pane>}`. A swap that Herdr refuses leaves both
   chats open. A close that Herdr refuses leaves the new chat beside the
   ended one. Each shows a notice.

Once Herdr accepts the split, New chat in the ended chat starts nothing
more, even after a refused swap or close, so the carried messages and
draft live in one new chat only. Only a split that Herdr refuses lets New
chat run again. The ended chat keeps its own box and saved draft. While a
switch of the session runs, or a terminal holds the session,
New chat starts nothing (see "Switch between chat and terminal").

The bar's reason comes from the `exit` line, or from `state.ended`, or is
`lost`. Each reason in "Exit" has its own text: `claude-exited`,
`stopped`, `signal` with the signal's name, `claude-failed`, `host-error`,
`claude-not-found`, `session-exists`, `session-not-found` and `lost`. An
unknown reason shows a plain "The session ended". The `exit` line's
`error` follows the reason, cut to its last 500 characters. An `error` of
white space alone adds nothing. Until a resume
has put them back, the bar also counts the unsent messages that Resume
will put back in the box (step 3 below).

Resume:

1. The mod checks the install again, as a new chat does, even when this
   mod copy found it ready before. Install progress and failure show under
   the bar, not in place of the rows.
2. The mod reads the session's state: locally `state.json`, remotely `tail
   --from latest`. A host runs for the id when, locally, `ended` is null
   and `beat_at` is younger than **stale**, or, remotely, `tail` reports
   `alive: true`. Then the mod only attaches to it, as when another pane
   resumed the session first. Of the messages in step 3 it then puts back
   only this pane's rows that the host never took. Otherwise it runs
   `sessions --cwd <cwd>` with `state.json`'s `cwd`, on the same machine.
   When that names the session id that `state.json` `session_id` names
   with `host: "alive"`, the resume stops with a reason. `run` refuses that
   case too, with exit code 3. A `state.json` that cannot be read, is of
   another protocol or has no absolute `cwd`, and a `sessions` call that
   fails or prints no list, stop the resume too, so no host starts.
3. It takes the old run's unsent messages from `state.json`, before
   anything can delete them: `ended.unsent` when the host exited, or
   `queue.items` when it was lost and `ended` is null. It adds the rows of
   this pane that the host never took, which show as refused with `ended`.
   An unsent entry that is not an object with a string `text` is skipped.
   It puts their texts back in the box, in order, ahead of the text already
   there, each apart by a blank line, and their paths with the box's
   attachments. It does this once until the pane attaches again, so a
   resume that fails and a second Resume do not put the same messages back
   twice.
4. It starts `hc run … -- node host.mjs run --id <id> --resume`, in
   `state.json`'s `cwd`, on the same machine, with the mod's current host
   version. The new run deletes the old run's files. The mod waits for the
   start as "Attach" step 1 says, but the old run's `state.json` is there
   from the first check. So only a `state.json` whose `run` is greater than
   the old run's counts as the start. A failed start shows its reason under
   the bar, and Resume stays.
5. The new run writes `start` as seq 1 and then `history`, so the mod
   drops the old rows and starts its rows again from the replayed
   transcript. The bar gives way to the box.

### Continue in chat (D9)

Continue in chat is the way into a chat. A Claude Code session that ran in
a terminal and has ended can go on in a chat, and a new session can start
there. The palette's **Continue in chat** runs the `agent-chat-pane`
header copy's `continue` command. Only the copy of the focused pane acts.
When that pane has no terminal, such as a chat pane, it shows a notice and
nothing more. Otherwise it opens a dialog of the `agent-chat` mod with
`openOverlay`, with the props
`{"continue": {"terminal", "pane", "space", "cwd"}}` from `focused()`.
The header's Chat choice runs the same steps in the chat pane that takes
the terminal's place, with no dialog (see "Chat, from a terminal pane"). The header copy makes no host call. The dialog copy, which Herdr builds
inside that `openOverlay` call, waits for its first task before it does
anything, as a chat pane does:

1. It takes the space's machine from `spaces()`, and the folder when it is
   absolute. A request with no terminal, no pane or an unknown space is
   refused.
2. It reads the terminal in `terminals()`, which has no `agent` field.
   There the agent is the `app` of the agent's `report`, or else the `key`
   of the terminal's `program` when that program is a `shell` or an
   `agent`. Claude Code no longer runs there when the terminal's `state` is
   not `live`, or when that agent does not match `/claude/i`, such as the
   `shell` of a terminal whose Claude Code exited. When `terminals()` names
   no agent or does not list the terminal, the dialog runs
   `hc get --json <terminal>` from its own copy. Claude Code no longer runs
   there when that record's `state` is not `live`, or when none of its
   `status.app`, `foreground.name` and `foreground.argv[0]` matches
   `/claude/i`. A terminal that `terminals()` does not list, and that
   `hc get` answers with the error kind `not_found`, has ended, so Claude
   Code no longer runs there. When Claude Code runs there, the dialog says to exit Claude
   Code in the terminal first. When `hc get` fails, or its record has no
   `state` or names no program, the dialog says that it cannot tell. Either
   way it checks no install, lists nothing and starts nothing. It never
   ends the Claude Code that runs there.
3. It runs the install check for the machine.
4. It takes the terminal's own folder, as Herdr names it. With no
   absolute folder, the dialog says so and lists nothing.
5. It runs `sessions --cwd <folder>` on the terminal's machine, and lists
   the sessions with a lowercase UUID as id, newest first, each with its
   title on one line, cut to 200 code points, and its age. The title is
   the reply's `title`, or else the first prompt as it was said: a slash
   command as `/name args`, a `!` line as `! command`, and any wrapper tag,
   such as `pasted_content`, removed, even one the cut left open or split.
   Other tag-shaped text, such as `List<String>`, stays. A
   **New chat** row comes first. It picks no session itself, on this
   computer or another machine. A session whose `host` is `alive` shows as
   running in a chat and cannot be picked. When the list holds no session,
   the dialog shows no list and goes on to step 6 as for New chat.
6. On a pick, it runs the check of step 2 again, and refuses when Claude
   Code runs there by then or it cannot tell. Otherwise it hands the start
   over in `agent-chat.start`, splits a chat pane to the right of the
   terminal's pane with `{session: <id>, machine}`, and closes itself after
   the split, as "What the pane holds" says. For a picked session, `<id>`
   is the session id and the start is `{"folder": <folder>, "resume":
   true}`. For New chat, `<id>` is a new lowercase UUID and the start is
   `{"folder": <folder>}`.

The chat pane then starts the host as "What the pane holds" says. For a
resume start it runs the install check, asks `sessions` again, runs
`run --id <session id> --resume` in the folder on that machine, and waits
for the new run. The host replays the transcript as history, and the
session continues as a chat. The terminal pane is left as it is. Every
host call, the install check and the install included, runs in the copy
that waits for its answer, so a dialog closed with Esc leaves nothing
behind that another copy waits on.

### Switch between chat and terminal

The `agent-chat-pane` header gives each session a Chat | Terminal switch,
which shows one button, the one for the view the pane does not show,
so the user can go back to plain Claude Code in a terminal at any time, and
come back to the chat later. Each direction replaces the pane in place, and
does so as soon as Herdr shows the new pane: it opens the new pane beside
the old one and puts it in the old pane's place at once. When the old pane
is the only pane in view in its tab, because it is alone there or zoomed,
the new pane covers it with `pane.zoom`, so the work beside it stays out of
view. Beside other panes the new pane takes the old pane's slot with
`pane.swap`, because a zoom would hide those panes too. The old pane stays
until the switch has finished, behind the new one or beside it, and then
goes. The new pane shows its own start: Claude Code drawing in the
terminal, or the chat saying that it starts.

Only one process runs a session at a time. So each direction ends the
other side, the host with `stop` and Claude Code in a terminal with a
typed `/exit`, and starts Claude Code on the session only once that side
has ended. The swap, the split and every check overlap with that end; only
the start of Claude Code waits for it.

Which switch a header draws:

- An `agent-chat` pane that `agent-chat.hosted` names draws Terminal only.
- Every other terminal pane draws Chat only. Other mod panes, and an
  `agent-chat` pane the record does not name, draw none.

**Terminal, from a session chat pane.** The header copy cannot reach the
chat's host, so it hands the switch to the chat copies. It writes the
shared value `agent-chat.switch`, an object keyed by pane id:
`{"<pane>": {"session": <id>, "at": <time>}}`, and keeps the other entries
that are under **switch hand-off** old. It then runs the app command
`agent-chat.switch`, which reaches the `nextCommand()` of every shown
`agent-chat` copy. A session chat copy listens for it from its first task,
never during its own start. On `switch`, the copy takes the first entry
under **switch hand-off** old whose `session` is its own `<id>`, and
removes it in the same step, so only one copy acts. A stale, future or
malformed entry is no request.

A copy that took a request then reads the shared value
`agent-chat.switching`, an object keyed by the chat's `<id>`:
`{"<id>": <time>}`. While its own switch runs, or while an entry for its
`<id>` is under **switch run** old, it starts nothing and shows a notice.
Otherwise it writes its entry, and removes it when the switch ends. A copy
that closes during the switch never sees its calls end, so its entry
clears only when it is **switch run** old. Until then no copy can start a
switch of that session. Each write drops entries that are stale, from the future or
malformed. So a second click, in any copy of the chat, cannot start a
second terminal.

The switch resumes the `state.json` `session_id` that the chat read last.
That id changes on `/clear`. Until the chat has read one, the switch uses
the chat's `<id>`. The copy then:

1. Refuses an id that is not a lowercase UUID. It then checks that Herdr
   lists the chat pane in a tab of a space on the session's machine. A pane
   Herdr no longer lists stops the switch. So does a live terminal in
   `terminals()` that holds the session: one whose `labels` has
   `agent-chat.terminal` set to the session id, or whose `argv` is the
   split's own `argv` of step 3 with that session id as its sixth word,
   and where Claude Code runs, or Herdr cannot tell whether it runs, by
   the rules of step 2 of "Continue in chat". Such a terminal is left
   from an earlier switch, as after a close Herdr refused or a pane that
   showed too late, and may run the session. A labelled or marked
   terminal whose Claude Code has exited, as one that "Chat, from a
   terminal pane" parked, runs the login shell of its line and holds
   nothing.
2. Runs every check that can refuse before it opens a terminal or stops
   anything, so a refusal leaves the host running. A chat that shows an
   end of a kind other than `ended` (the host ended or was lost) or
   `missing` stops the switch. So does a chat that has not attached and so
   knows no host, and a chat with no absolute folder from `state.json`
   `cwd`. While the host runs, the chat must know the host's process id
   from `state.json` `pid`, an integer above 1, or the switch stops. It
   then runs `sessions --cwd <folder>` on the same machine. A list that
   fails stops the switch. When the chat already shows the Ended bar, a
   list that names the session id with `host: "alive"` stops it too. While
   the chat's own host runs, the list names the session as alive because
   of that host, so this check applies only to an ended chat.
3. Notes the ids of all panes in `panes()`, and whether the chat pane is
   the only pane in view in its tab: alone there, or zoomed
   (`PaneInfo.zoomed`). It then runs `pane.split {direction: "right",
   pane: <chat pane>, argv: ["/bin/sh", "-c", <line>, "sh", <folder>,
   <session id>, <host pid>]}`. `<host pid>` is the decimal `pid` of step
   2 while the host runs, and an empty string when the chat already shows
   its end. The line never reads the session id word. It marks the
   terminal, so the switch can find it in `terminals()` without its pane.
   Herdr starts the terminal on the machine of the chat's space, which is
   the host's machine, and labels it with that space and tab, like any
   terminal it splits in, so the pane is kept by that machine's core. When
   the list of step 2 names the session id, the line resumes the session:

   ```sh
   cd "$1" || exit; while [ -n "$3" ] && kill -0 "$3" 2>/dev/null; do sleep 0.05; done; s="${SHELL:-/bin/sh}"; "$s" -l -c 'claude --resume <session id>'; if [ $? -eq 127 ] && [ -x "$HOME/.local/bin/claude" ]; then "$HOME/.local/bin/claude" --resume <session id>; fi; exec "$s" -l
   ```

   The loop holds Claude Code back while the host's process lives. It
   reads it every 50 ms with `kill -0`, which sends no signal. The host
   exits only after Claude Code under it has ended and it has written
   `state.ended`, so Claude Code in the terminal never runs beside it.
   With no pid the loop ends at once.

   When the list does not name the session id, the session has no
   transcript yet: Claude Code writes none until the first message, and
   `claude --resume` of such a session prints "No conversation found" and
   exits. There is no conversation to lose, so the line starts a new
   Claude Code session under the same session id in the folder instead,
   with `claude --session-id <session id>`, after the same loop:

   ```sh
   cd "$1" || exit; while [ -n "$3" ] && kill -0 "$3" 2>/dev/null; do sleep 0.05; done; s="${SHELL:-/bin/sh}"; "$s" -l -c 'claude --session-id <session id>'; if [ $? -eq 127 ] && [ -x "$HOME/.local/bin/claude" ]; then "$HOME/.local/bin/claude" --session-id <session id>; fi; exec "$s" -l
   ```

   Every later step is the same for both lines. The label of step 6 and
   the split's argv name the chat's session id in both cases, and the new
   terminal runs that session in both cases.

   `pane.split` takes no folder, so the line changes to the folder, which
   it gets as `$1` and never as part of the line. Claude Code runs inside
   the user's login shell, which finds `claude` on its own `PATH`. When
   that shell cannot find it (exit code 127), the line runs
   `~/.local/bin/claude`, which is the host's own fallback. When Claude
   Code exits, through `/exit` or otherwise, the line starts the login
   shell in its place, so the terminal and its pane stay. A split that
   Herdr refuses stops the switch, and nothing has stopped.
4. Waits up to **show wait**, read every **switch step**, for exactly one
   new pane in the chat's tab whose `terminal` is set. That pane and its
   terminal are the switch's own. Two new panes there, or none, stop the
   switch, and it closes neither pane and stops nothing. It then looks in
   `terminals()` for its own terminal by the mark of step 3, among the
   terminals that were not live before the split. A terminal of the
   session from an earlier switch, such as a parked one, is never taken
   for its own. When it finds one, it runs `hc kill --json <address>` for
   an address on the session's machine. A terminal that shows after that
   look stays, and step 1 then stops every later switch, Resume and New
   chat while Claude Code runs in it.
5. Puts the terminal in the chat's place as soon as it shows. When the
   chat pane was the only pane in view, it runs `pane.zoom {pane: <new
   pane>}`, unless the new pane is zoomed already. A zoomed chat hands its
   zoom to the terminal that way. Beside other panes it runs
   `pane.swap {pane: <new pane>, target: <chat pane>}`, so the terminal
   takes the chat's slot and the chat waits beside it. A zoom or swap that
   Herdr refuses changes nothing else.
6. Checks that the terminal's address is on the session's machine: it has
   the `<machine>/` prefix for a remote session, and no `/` on this
   computer. It then runs `hc label --json <address>
   agent-chat.terminal=<session id>`. The label tells the way back to the
   chat that this terminal's pane stays after Claude Code exits (see
   "Chat, from a terminal pane").
7. When the chat shows no end, it sends the `stop` command, as `/exit`
   does, and waits up to **end wait** for the chat to end, read every
   **switch step**, through an `exit` line or `state.ended` as "A dead
   host" says. A stop that cannot be delivered, or a host that does not
   end in time, stops the switch. After the stop, only an end of kind
   `ended` or `missing` lets the switch go on. Any other kind means the
   chat cannot tell whether its host ended, and the switch fails with a
   notice. A chat that already shows the Ended bar sends no stop.
8. Waits up to **Claude wait**, read every **switch step**, until Claude
   Code runs in that terminal, by the rules of step 2 of "Continue in
   chat". Until `claude` starts, the terminal reads as a shell with no
   Claude Code, so one such read does not end the wait.
9. Runs `pane.close {pane: <chat pane>}`. When the chat was alone in its
   tab and not zoomed, and Herdr still shows the terminal zoomed, it runs
   `pane.zoom {pane: <new pane>}` once more, so the tab looks as before.

From the click until the switch ends, the chat pane shows the switch's
progress in place of its composer and its Ended bar. Each failure shows a
notice with its reason. A failure in steps 1 to 4 opens no terminal of the
switch's own and leaves the host running. When step 6, 7 or 8 fails, the
switch ends its own new terminal and brings the chat back to its place, so
Claude Code never runs the session beside the chat. It runs `pane.close
{pane: <new pane>}`, Herdr's own route, which closes the pane and ends its
terminal. When Herdr refuses that, it runs `hc kill --json <address>`, but
only for an address on the session's machine, swaps the chat back into its
slot when step 5 swapped it, and ends the terminal's zoom. It then gives a
zoomed chat its zoom back. The notice says whether the terminal ended. A
failure of step 6 or 7 comes before Claude Code starts in the terminal,
because its line still waits for the host. After a failure of step 7 the
host still runs, unless it ended meanwhile. After step 7 succeeds the chat
shows the Ended bar, whose Resume starts the session in a host again.

A close of the chat pane that Herdr refuses leaves both panes, and Claude
Code runs in the terminal. When the terminal is zoomed then, the switch
runs `pane.zoom {pane: <new pane>}` once more, which ends the zoom, so the
chat is in view beside the terminal. The switch ends no other terminal,
and never kills or signals the user's terminals or a Claude Code process
that it did not start. It ends the host only with `stop`.

While a switch of the session runs, in this copy or as an
`agent-chat.switching` entry under **switch run** old, and while a
terminal holds the session as step 1 says, the Ended bar's Resume and New chat
start nothing and show a notice. Only one process may run a session.

A copy takes a request only for its own pane: the pane in `props().pane`
when Herdr lists it as an `agent-chat` pane, or else the one live
`agent-chat` pane that `agent-chat.hosted` records for the chat's `<id>`,
as New chat finds it. With no such pane, the copy takes nothing. So with
two chat panes on one session, only the copy whose pane the entry names
acts.

**Chat, from a terminal pane.** The header opens no dialog and makes no
host call. Its copy runs, in order:

1. It finds the space of the terminal's tab in `spaces()`. With none, it
   shows a notice and opens nothing. It then reads the shared value
   `agent-chat.taking`, an object keyed by terminal address:
   `{"<terminal>": <time>}`. While an entry for the terminal is under
   **switch run** old, a switch of that terminal to a chat runs, so it
   opens nothing and shows a notice. Otherwise it writes its entry and
   keeps the other entries under **switch run** old. So a second click
   on Chat cannot open a second takeover pane.
2. It picks a lowercase UUID as the takeover token, and runs `pane.split
   {direction: "right", pane: <terminal pane>, mod: "agent-chat", props:
   {takeover: <token>}}`. It waits up to **split check** for one new
   `agent-chat` pane in `panes()`. A split that Herdr refuses, or a pane
   that does not show, ends the switch with a notice.
3. When the terminal pane was alone in its tab before the split, or
   zoomed, and the chat pane is not zoomed, it runs
   `pane.zoom {pane: <chat pane>}`. The chat fills the tab, and the
   terminal stays out of view while Claude Code exits there. It then runs
   `pane.swap {pane: <chat pane>, target: <terminal pane>}`, so the chat
   takes the terminal's place at once, and the terminal sits beside it.
   A swap that Herdr refuses closes the new chat pane and shows a notice.
   Before that close, a terminal that was zoomed gets its zoom back with
   `pane.zoom {pane: <terminal pane>}`. The terminal stays where it was.
   A split or swap that fails removes the `agent-chat.taking` entry.
4. It hands the work to the chat copy in the shared value
   `agent-chat.takeover`, an object keyed by token:
   `{"<token>": {"terminal", "pane", "chat", "machine", "cwd", "at"}}`,
   with the terminal's address and pane, the chat pane, the space's
   machine or null, and the pane's folder or null. It keeps the other
   entries that are under **switch hand-off** old.

The chat copy with `takeover` props shows the switch's progress in its
pane. From its first task it waits up to **switch hand-off**, read every
**switch step**, for the entry
of its token, and removes it when it takes it. With no entry, it says so
and offers no action. Otherwise it runs, in order:

1. It reads the terminal as step 2 of "Continue in chat" says. When Claude
   Code runs there, it checks that the terminal stays after the exit. When
   Claude Code is the terminal's own program, as after
   `hc run --bg claude` or `exec claude`, `/exit` ends the terminal and
   Herdr closes its pane. So the check passes only when
   `hc get --json <terminal>` shows a `foreground.pid` other than the
   terminal's `pid`, which means a process such as a shell runs above
   Claude Code, or when that record's `labels` has `agent-chat.terminal`
   set to a session id. Only the switch to a terminal sets that label, on a
   terminal whose line starts the login shell after Claude Code exits.
   There `sh` and Claude Code share one process group, so the `pid` test
   cannot see the shell. Otherwise the pane types nothing and refuses.
   While Claude Code runs, and before anything is typed, the pane also
   reads which session it runs. It takes `foreground.pid` from
   `hc get --json <terminal>` and, on the terminal's machine, runs
   `node -e <script> <pid>`, which prints the record Claude Code keeps for
   that running process: `sessions/<pid>.json` in `CLAUDE_CONFIG_DIR`, or in
   `~/.claude` when that is unset. The record counts only when it is JSON
   whose `pid` is that same pid and whose `sessionId` is a lowercase UUID.
   Its `sessionId` is the terminal's own session, and its `cwd`, when
   absolute, is the folder for every later step in place of the pane's.
   Claude Code changes the record's `sessionId` on `/clear` and removes the
   record when it exits, so it is read before `/exit`. A probe on Claude
   Code 2.1.335 showed both. The line "Resume this session with: claude
   --resume <id>" that Claude Code prints on exit is not used: a session
   with no message prints none, so the last such line on the screen can
   belong to an earlier session in the same terminal. A record that is
   missing or does not match leaves the session to step 4.
2. It types `/exit` into the terminal with
   `hc send --json --if idle <terminal> -- /exit`, as a user would type
   it. With `--if idle`, hc checks that Claude Code reports `idle` when the
   request arrives, not when it types, and it can type later. A probe
   measured that hold at 0.08 to 0.6 s on a quiet terminal, up to about
   3 s, and up to 60 s while a person's unsent draft is open. When hc
   refuses with the error kind `status_mismatch`, the pane reads the
   terminal's `status.state` with `hc get --json <terminal>`. A Claude Code
   that waits after a turn reports `done`, and nothing turns it back to
   `idle`. So on `done` the pane sends
   `hc send --json <terminal> -- /exit`, with no `--if`, and hc still
   refuses a blocked program on its own. On any other status the pane types
   nothing and names that status. When `hc get` gives no status, the pane
   types nothing and says that Herdr could not read it. A send that fails
   in another way shows hc's reason. Whether a typed
   `/exit` can join a person's unfinished draft is not yet measured (see
   "Not yet measured").
3. It reads the terminal every **exit step** until Claude Code no longer
   runs there. **exit wait** starts when the send returns, because hc can
   hold a send while a person types. A Claude Code that still runs after
   **exit wait** gets its own text. When Herdr cannot tell whether Claude
   Code runs, the pane types nothing and refuses. A refusal after the
   send returned, as when **exit wait** runs out or Herdr cannot tell once
   Claude Code ended, still waits for whether the switch made the terminal,
   as step 4 finds it, so a later **Back to terminal** closes such a
   terminal as step 6 says.
4. It runs the install check for the machine. The terminal's own session
   is the one the record of step 1 names. With no record, it is the one in
   the `agent-chat.terminal` label of `hc get --json <terminal>`, which
   only a terminal the switch made carries. With neither, the session
   cannot be known, and the pane lists the folder's sessions, as step 5
   says. It also finds whether the switch
   made the terminal, as step 6 says. The folder is the pane's folder.
   With no absolute folder, it refuses.
5. It runs `sessions --cwd <folder>` on the terminal's machine, once the
   install check and the folder of step 4 are known. None of the reads of
   steps 4 and 5 depends on Claude Code, so they run at the same time as
   the wait of step 3, from the moment the send returns. When nothing was
   typed, they run after step 3. Their answers count only after Claude
   Code no longer runs, and the chat starts no host before then. When the
   list names the session, it has a transcript, and the chat resumes it:
   the `agent-chat.start` offer is `{"folder": <folder>, "resume": true}`
   and the chat's `<id>` is the session id. A session whose `host` is
   `alive` is refused. When the list does not name a session that the
   record of step 1 named, it has no message yet, and the chat starts it
   new with the offer `{"folder": <folder>}` under that session id. The
   pane never shows a list and never starts another session in that case.
   When the list does not name a session that only the label named, or the
   terminal named none, the pane shows the list in its own place, as step
   5 of "Continue in chat" says, with **New chat** first and **Back to
   terminal** below it. A pick runs the check of step 2 of "Continue in
   chat" again, and refuses when Claude Code runs there by then or Herdr
   cannot tell. A picked session gets the offer `{"folder": <folder>,
   "resume": true}`, with the session id as `<id>`. New chat starts a new
   session in that folder on that machine, under a new lowercase UUID,
   with the offer `{"folder": <folder>}`. When the list holds no session,
   the pane shows no list and starts that new session at once. A list
   that fails stops the switch.
6. It records its pane in `agent-chat.hosted` as
   `{"session": <id>, "machine", "takeover": <token>}`, writes the offer,
   and opens the chat in the same pane, which takes the offer as "What the
   pane holds" says. Once the chat has attached, it puts the terminal
   away. A terminal that "Terminal, from a session chat pane" made has its
   `agent-chat.terminal` label set to a session id in `terminals()` or
   `hc get --json <terminal>`, or has the split's `argv` of its step 3
   with a session id as its sixth word. The copy closes such a
   terminal, so no pane-less shells pile up after each round trip. It runs
   `pane.close {pane: <terminal pane>}`, Herdr's own route, which closes
   the pane and ends its terminal. Closing that terminal also ends
   anything else the user started in its login shell, such as a
   background job. When Herdr refuses that, it runs
   `hc kill --json <terminal>`, but only for an address on the session's
   machine. When neither ends it, and for every terminal the user started,
   it runs `terminal.park {terminal}`, which removes the terminal's pane
   and keeps the terminal running. Claude Code no longer runs there by
   then. A park that Herdr refuses shows a notice and leaves both panes.

When a step refuses or fails, the chat's start or install fails before it
attaches, or the started host ends before it attaches, the pane shows the reason and one action, **Back to
terminal**. When step 1 read a record and the refusal is not `alive`, the
action first reads the terminal as step 2 of "Continue in chat" says. When
Claude Code no longer runs there, because step 2 ended it, the action
brings Claude Code back with that session in a new terminal and types
nothing into the user's terminal. When `agent-chat.hosted` records a live
`agent-chat` pane other than the chat pane for that session, as after a
second Chat on the terminal started a chat for it, the action starts
nothing, shows a notice, and puts the terminal back as below, so two
processes never run one session:

1. It runs `pane.split {direction: "right", pane: <chat pane>, argv:
   ["/bin/sh", "-c", <line>, "sh", <folder>, <session id>, ""]}`, the line
   of step 3 of "Switch between chat and terminal" with no host pid, so it
   starts Claude Code at once. The line resumes the session when the list
   of step 5 named it or no list ran. When the list did not name it, the
   session has no message yet, and the line starts `claude --session-id
   <session id>`, so the new terminal runs that session and its label
   names it. The folder is the record's. A list that failed leaves
   `--resume`, so a session with no message ends in the Claude wait of
   step 3 and the failure below.
2. It waits up to **show wait** for exactly one new terminal pane in the
   chat's tab. It moves a zoomed chat's zoom to that pane with `pane.zoom`,
   and else runs `pane.swap {pane: <new pane>, target: <chat pane>}`.
3. It checks that the address is on the session's machine, runs `hc label
   --json <address> agent-chat.terminal=<session id>`, and waits up to
   **Claude wait** until Claude Code runs there.
4. It runs `pane.close {pane: <chat pane>}`, and puts the user's terminal
   away as step 6 does.

When one of these steps fails, it ends its own new terminal and nothing
else. It closes the new pane with `pane.close`. When Herdr refuses that, it
runs `hc kill --json <address>` on the session's machine only, and swaps
the chat back into the new pane's place. A pane that does not show within
**show wait** is found by the session id in its split argv, among the
terminals that were not live before the split, and is killed the same way.
It then gives a zoomed chat its zoom back, shows a notice, and goes on as
below. When Herdr refuses the close and the kill fails, or the address is
not on the session's machine, the new terminal stays open and can still
run the session, and the notice names its address and says so. The user's terminal gets no send, kill or park on a failure. When
the chat pane closes, or its takeover ends, before Claude Code runs in the
new terminal, the action ends that terminal the same way and shows no
notice, unless the new terminal stays open, when the notice names it as
above. A closed copy removes the terminal's `agent-chat.taking`
entry. In every other case, and after such a failure, the action puts the
terminal back. When
the chat pane is zoomed, it first runs
`pane.zoom {pane: <terminal pane>}`, which moves the zoom to the
terminal. It then runs `pane.swap {pane: <chat pane>, target: <terminal
pane>}`, then `pane.close {pane: <chat pane>}`. A swap that Herdr refuses
shows a notice and keeps both panes. The terminal is closed or parked only
after the chat attaches, or once Claude Code runs the session in the new
terminal of **Back to terminal**, so the session always keeps its terminal
or its chat.

The chat copy removes the terminal's `agent-chat.taking` entry when its
takeover ends: on a refusal or failure of steps 1 to 5 or of a pick, after the swap of
**Back to terminal** or once its new terminal runs Claude Code, and when it closes or parks the terminal, whether
Herdr refuses that or not. While the takeover runs and the copy is open,
the copy writes the entry again each time it is **switch hand-off** old,
so a takeover that runs longer than **switch run**, as through a long
install, or a session list that waits for a pick, still holds the
terminal. It stops at a refusal or failure, after the swap of **Back to
terminal**, and when it offers **Back to terminal** for a refusal or a
failure. **Back to terminal** writes the entry again when it starts, so
a Chat on the terminal starts nothing while the new terminal starts, and
writes it again each time it is **switch hand-off** old while it runs. It
removes the entry once it ends, whether it succeeds or fails. A copy that
closes during the takeover leaves the entry, which then holds
the terminal until it is **switch run** old. So does a pane that gets no
hand-off, because it never learns the terminal.

A pane restored after a Herdr restart still has its `takeover` props. When
`agent-chat.hosted` records a live `agent-chat` pane with its token, the
copy opens that session's chat and runs none of the steps above.

The palette's Continue in chat keeps its dialog, as above. Both show the
same list, so a chat always opens through Continue in chat.

A terminal that the switch started with `claude --session-id`, for a
session with no transcript, takes the same way back. While Claude Code
runs there, the chat continues the session its record names. After that
Claude Code has exited, only the label is left, and it names the same
session. When the list does not name it, because nobody sent a message
there, the pane lists the folder's sessions under **New chat**.

| Name | Value | What it bounds |
|---|---|---|
| switch hand-off | 10 s | Age of an `agent-chat.switch` or `agent-chat.takeover` entry, past which a chat copy takes it as no request, and how long a takeover pane waits for its entry |
| switch run | 120 s | Age of an `agent-chat.switching` or `agent-chat.taking` entry, past which a copy no longer counts that switch as running |
| end wait | 30 s | Wait for the host to end after the switch's `stop` |
| show wait | 10 s | Wait for the new terminal to show in Herdr's pane list |
| Claude wait | 20 s | Wait for Claude Code to run in the new terminal |
| exit wait | 30 s | Wait for Claude Code to exit after the send of `/exit` returns |
| exit step | 50 ms | Time between two reads of the terminal during the exit wait |
| switch step | 50 ms | Time between two reads of Herdr's panes and terminals, or of the chat's end, during the waits of the switch to a terminal, and between two reads of `agent-chat.takeover` while a takeover pane waits for its entry |

### The host view (D4)

The host view is a development aid. It shows the last lines of the host
terminal's output inside the chat, in place of a layout pane for the host.

- The chat pane reads Herdr's `settings.json` once, in its first task. The
  view exists only when the file holds `"agent-chat.showHost": true`. With
  the setting off, the pane draws no host view and runs no `hc ls` and no
  `hc read`.
- The view starts closed. A toggle at the top of the chat opens and closes
  it.
- While it is open, the pane runs `hc read <address> --lines 40` at once,
  and again 2 s after each read ends. Closing the view or the pane ends the
  reads, and closing the view drops the text it held.
- One chat runs at most one `hc ls` or `hc read` at a time. A view opened
  again while an earlier read is still running starts no read of its own.
  It waits for that read, discards its result, and reads again at once.
- `<address>` is the one `hc run` returned, when this pane started the
  host. A pane that did not start the host, such as one restored after a
  Herdr restart, runs `hc ls --json --all --label agent-chat.session=<id>`
  and takes the terminal whose `state` is `live`, else the last one listed.
  `hc ls` lists the terminals of every machine, with a `<machine>/` prefix
  on a remote address, so no `--on` is needed.
- The view keeps the last 8192 characters of a read, and only the latest
  read.
- A read that fails, or an `hc ls` that fails, shows as a failed read, and
  the next read lists the terminals again. A session with no labelled
  terminal shows that none was found.

## The memory bound

All mods share one script VM capped at 256 MiB. Running out shows as `null`
banners on many mods at once (herdrdev/herdr-app#1578). So neither the mod
nor anything this page defines may need memory that grows with a session's
length.

### What the mod may hold, per chat

- Rows: at most **window**. When a new row passes it, the oldest rows go.
  A row holds what it draws, not the line it came from. A tool result longer
  than 8 KiB keeps its first 8 KiB and the `seq` of its line, so Show all
  reads that one segment again on demand.
- Raw text: one segment, at most **segment**, or one `tail` reply, about
  2.25 MiB at most (see "`tail`"), at a time. The mod drops it once it has
  converted the lines. It never holds a whole log, a whole transcript, or
  two raw reads at once for one chat.
- `live.json`: the latest one, at most **live**.
- Pending rows: at most **pending**, the refused and withdrawn rows
  included, and the commands of at most 20 running `!` lines.
- Open cards: one per open request, which `state.json` bounds by
  **state**, with the picks and own answer typed into each. A card's
  state goes when its request closes.
- The agents strip: at most **tasks** task rows. When a new row passes
  it, an ended row goes first, else the oldest. Each row keeps its type,
  and its task and current step cut to 80 characters.
- `state.json` and `init.json`: the latest of each, at most **state** and
  **init**. Of `init.json` and `commands_changed`, the pane keeps only the
  command list it draws. A local session pane also keeps its last disk
  list.
- Bookkeeping: `run`, the last `seq`, the character offset in the segment
  it reads, and the `live.json` `rev`.
- The host view, while it is open: the last 8192 characters of one `hc
  read` (see "The host view").

A chat pane that closes drops all of it. Scrolling above the window reads
older segments on demand and drops the newest rows to stay within
**window**.

### How the log stays bounded

- No partials in the log. Streaming goes to `live.json`, which is rewritten,
  not appended, and is at most **live**.
- No `system/thinking_tokens` in the log.
- Each line of every kind is at most **line**, and each string in it at
  most **string**, by the cut rule.
- Segments are at most **segment**, `state.json` at most **state**,
  `init.json` at most **init** and `live.json` at most **live**. So every
  file the mod reads is one it can read whole, below `readTextFile`'s
  1 MiB.
- Queued and sent-but-not-taken text is at most **pending**, so `queue`
  lines, `exit.unsent` and `state.json` stay small however many messages
  wait.
- A run's log is at most **run log**. The oldest segments go first.
- A new run deletes the old run's log. History replay is at most
  **history**.
- `!` output is at most **bang output** per stream, and `notice` lines are
  rate-limited.
- An ended host's folder goes after **retention**, and so does a lost
  host's, counted from its last `beat_at`.

The host is a Node process outside Herdr, so its own memory does not count
against the VM. It still reads transcripts and logs as streams.

## What each unit builds

| Unit | Builds | From |
|---|---|---|
| 3 Host run | `run`, the folder, `lock`, `start`, `sdk`, `notice`, `exit`, `state.json` with the derived `session_state` and the tasks, segments, cuts, the child environment, `initialize`, `init.json`, `live.json` | "Starting a host", "The log", "Partial messages", "`state.json`", "`init.json`", "Limits" |
| 4 Host inbox | The inbox, every command, `ack`, `request`, `answered`, `cancelled`, `queue`, `sent`, `taken`, `withdrawn`, `bang`, `bang_result` | "The inbox", "How things flow" |
| 5 Host tail | `tail`, `send` | "Subcommands" |
| 6 Host status | The OSC 7501 reports | "Status in Herdr" |
| 7 Host history | `history`, `history_end`, `sessions`, `version` | "History", "`sessions`", "`version`" |
| 8 Mod source | Local watch, remote tail, attach, backoff, dead-host checks, the memory bound | "Attach, reattach and the end of a host", "The memory bound" |
| 10 Launcher | `hc run`, install and update | "The parts", "Versions, install and update" |
| 11 Mod send | The composer in a session pane, `user` and `bang` commands, pending and queued rows, remote `send`. Edit, Cancel and Send now on a queued row, and Stop, are not in it | "The inbox", "How things flow", "`send`", "The memory bound" |
| 12 Command list | The session pane's command list from `init.json` and `commands_changed`, the provisional disk list, Terminal only built-ins, the starting state and the rows that wait for it | "Starting", "The command list", "Attach" |
| 13 Question cards | The session pane's question card from `request` lines and `state.requests`, the `answer` command for an answer and a cancel, the card's end on `answered`, `cancelled` and a refused ack, the asking sub-agent | "Permissions and questions", "Attach", "Sub-agents", "Limits" |
| 14 Approval cards | The session pane's approval card from `request` lines, `state.requests` and stubs, the bounded input, the `answer` command for Allow once, Always allow, Deny and Deny and stop, the card's end as for question cards, the asking sub-agent | "Permissions and questions", "Commands", "Sub-agents", "Limits" |
| 16 Controls | The session pane's Stop through `interrupt`, and its model, mode and effort controls through `set_model`, `set_permission_mode` and `set_effort`, shown from `state.json` and `init.json` | "Commands", "Interrupt", "Model, mode and effort", "`state.json`", "`init.json`" |
| 17 Lifecycle | The Ended bar, Resume, the Reconnecting line, the mismatch state with no Resume | "Ended, with Resume", "A dropped link", "Mismatch" |
| 17b Continue in chat | The palette's Continue in chat, the dialog with the pick list, the resume start in `agent-chat.start` | "Continue in chat (D9)", "What the pane holds" |
| 18 Switch | The header's Chat \| Terminal switch on session chat panes and terminal panes, `agent-chat.hosted`, `agent-chat.switch`, `agent-chat.switching`, `agent-chat.taking`, the sessions check before the split, the terminal split beside the chat with `pane.split` and put in its place at once with `pane.zoom` or `pane.swap`, its line held back by `kill -0` of the host's `state.json` `pid`, `claude --resume` of `state.json` `session_id` in a login shell, or `claude --session-id` for a session with no transcript, labelled `agent-chat.terminal`, the stop and wait, confirmed before the chat closes and ended when it fails, messages held before the chat attaches, the typed `/exit`, the closed or parked terminal, New chat on the `session-not-found` Ended bar | "Switch between chat and terminal", "What the pane holds", "Continue in chat (D9)", "Ended, with Resume (D6)" |

## Not yet measured

These points rest on the SDK's types or on inference, not on a recording.
The unit named records a fixture and corrects this page if it differs.

- Whether `claude --session-id <id>` starts cleanly for an id whose
  earlier Claude Code ran and exited with no message, so wrote no
  transcript. The switch and **Back to terminal** rely on it (unit 18).

- Whether `hc get --json` names Claude Code's own process as
  `foreground.pid` in a remote terminal, and in a terminal the switch made,
  where Claude Code runs under `sh` and a login shell, so that the takeover
  finds its session record there. A local login shell that runs `claude`
  names it (unit 18, live check).

- `cancel_async_message` on a message sent mid-turn (unit 4).
- Whether a replay keeps the `uuid` the host gave its message. The text
  match covers it either way (unit 4).
- The replies of `hc run --bg --json` (`address`) and `hc get --json`
  (`state`), and what `hc read --lines` prints for a terminal whose program
  has ended. The launcher rests on the forms the browser-panel mod met.
  Unit 10's tests use fakes of them (unit 10, live check).
- Whether a mod copy that `openOverlay` opens gets the `props` of its
  spec beside `overlay`, and whether `focused().terminal` of a remote
  terminal has the same `<machine>/` form as `terminals()` `address`.
  Continue in chat rests on both (unit 17b, live check).
- `terminal.keep` cannot place a terminal that `hc run --no-parent`
  started with no labels. On 2026-12-02 the switch ran that `hc run`, then
  `terminal.keep {terminal, place: "right"}`, and Herdr showed the toast
  "no running terminal" three times. The terminals `t4n`, `t4p` and `t4q`
  stayed with no pane. `hc ls --json` listed all three, but `herdr-app ls`,
  which lists every pane's terminal and its sub-agents, named none of
  them. Herdr's guide says why: the app shows only terminals labelled
  `herdr.space` and `herdr.tab`, and sub-agents of a terminal in a pane.
  `herdr-app commands` describes `terminal.keep` as "Give a running
  terminal without a pane (a sub-agent) a pane". A terminal with no
  parent and no label is another app's terminal to Herdr, so keep finds
  no terminal (unit 18, live check).
- The same live check showed a second fault. The session had had no
  message, so Claude Code had written no transcript. `claude --resume`
  printed "No conversation found with session ID" and exited, and the
  line's login shell took its place. A later live check showed that
  stopping the host and then refusing left an empty chat ended, with no
  Resume and no way forward. The switch now runs `sessions` before the
  stop, and starts a new Claude Code session under the same id with
  `claude --session-id` when the list does not name the session. The Ended bar for `session-not-found` offers New chat (unit 18,
  live check).
- Whether `pane.split {direction: "right", pane: <chat pane>, argv}` runs
  the `argv` as given, with `$1` as the folder, or inside the user's
  interactive shell, as `tab.new` runs an agent. Herdr's guide and
  `herdr-app commands` list `argv` for `pane.split`, and the shipped mods
  use `pane.split` with an explicit `pane`. Also how soon the new pane
  shows in `panes()` with its `terminal` set, and whether a remote pane's
  `terminal` there has the `<machine>/` form. The switch takes a terminal
  without that form for a fault, and closes its pane (unit 18, live
  check).
- Whether a terminal that the switch placed survives a Herdr app restart.
  Hosts labelled with `herdr.space` and `herdr.tab` by `hc run` ended with
  `SIGHUP` on one. The switch's terminal is a split that Herdr starts
  itself, and Herdr's guide says the core keeps such terminal panes
  (`keep: true`), as it keeps every split (unit 18, live check).
- Whether `terminal.park` and `hc send` take a remote address, and whether
  `agent-chat.switch` reaches every shown `agent-chat` copy (unit 18, live
  check).
- Whether `pane.close` on the switch's new pane ends its terminal at once,
  as Herdr's guide says ("Close a pane and end its terminal"), and whether
  `hc label` takes a remote `<machine>/` address, as its help says
  (unit 18, live check).
- Whether `pane.close {pane: <terminal pane>}`, which a takeover runs on a
  terminal the switch made, really ends that terminal, and does not only
  remove its pane. The takeover falls back to `hc kill` only when Herdr
  refuses the close (unit 18, live check).
- Whether `pane.split` from a terminal pane that carries labels, such as
  `agent-chat.terminal`, leaves the new terminal without them. A copied
  label would make a takeover read the new terminal as one the switch
  made, and close it (unit 18, live check).
- Whether the chat pane fills the terminal pane's place in the tab once
  `terminal.park` removes the terminal's pane beside it (unit 18, live
  check).
- Whether `pane.split` beside a zoomed pane keeps that zoom, and whether
  a zoom ends when its zoomed pane closes in a tab that keeps two or more
  panes. Herdr's guide says only that a zoom ends when its tab is back to
  one pane. The switch zooms the chat when it is not zoomed after the
  split. It relies on neither case: it zooms only a pane that is alone in
  its tab, where the close brings the tab back to one pane, or one the
  user had zoomed, whose zoom it moves to the pane that stays. A
  live spike on 2026-11-28 showed that `pane.zoom` moves the zoom between
  panes in one call, that a hidden terminal keeps its size and its `hc`
  access, and that `terminal.show` into a mod pane does nothing (unit 18
  follow-up, live check).
- Whether a mod pane restored after a Herdr restart keeps its props, such
  as `takeover`, and its pane id, which the restored takeover pane needs
  to find its chat in `agent-chat.hosted` (unit 18, live check).
- Whether `pane.split` with `argv` runs that `argv` as given, or wraps it in
  the user's shell. Wrapped, `$1` is empty, and `cd ""` can leave the
  terminal where it started, so Claude Code runs in the wrong folder. And
  whether `terminals()`
  shows that `argv`, which the switch reads to find its own terminal
  without its pane (unit 18, live check).
- Whether a mod pane keeps its pane id across a Herdr restart.
  `agent-chat.hosted` is keyed by pane id, so a pane that comes back with
  a new id draws no switch (unit 18, live check).
- Whether a `/exit` that hc types after it waits on a person's unfinished
  draft joins that draft (unit 18, live check).
- The exit code of `hc send --if idle` for `status_mismatch`. The chat
  reads the error kind, not the exit code. hc's schema names
  `status_mismatch` (unit 18, live check).
- Whether Herdr closes a terminal's pane, and its tab when that pane was
  the last, once the terminal's own program exits, and whether `hc get`
  then answers `not_found` or a record whose `state` is not `live`
  (unit 18, live check).
- Whether the mod copies of one mod share module state, as the pending
  start and the ready machines need. Herdr's guide says copies share a
  promise (unit 10, live check).
- Whether Herdr drops a terminal's OSC 7501 status when its process is
  killed with `SIGKILL` before it writes `state=clear` (unit 17, live
  check). On 2026-12-02 a fake program, not a host, wrote
  `state=working:app=agent-chat` and then exited without `state=clear`.
  While it ran, `hc get --json` showed that `status`. Once it had exited,
  `status` was null, and `status_ms` was the same as `finished_ms`. So
  Herdr drops the status when the process ends. A `SIGKILL` of that program
  was not part of the check.
- A non-empty `still_queued`: its form rests on the SDK type, and only a
  test stub has produced one (unit 4).
- `apply_flag_settings` with `effortLevel`: its answer, whether Claude Code
  applies the level from the next message, and what it does with a level
  above the model's or the organization's limit. The host rests on the SDK
  type and its notes (unit 16, live check).
- The `<bash-input>`, `<bash-stdout>` and `<bash-stderr>` context form for
  `!` results: whether Claude Code writes it as one text block or several,
  and whether the model reads it the same way in a user message (unit 4).
- Whether tool or `Bash` processes that Claude Code started outlive a
  forced `SIGKILL` of Claude Code after a signal or `stop`, and whether the
  host should kill a process group instead (unit 17, live check). Only a
  real Claude Code with a running tool can show it, so unit 17 did not
  measure it.
- Whether a new file that `writeTextFile` writes can be seen half written.
  The host's retry covers it either way (unit 4).
- What Claude Code prints in stream-json mode for a slash word it does
  not list, sent as a user message. The pane sends such a word as typed
  (unit 12, live check).
- Whether Claude Code's replay of a message that carries `!` results keeps
  them as separate text blocks ahead of the text, as the host sent them.
  The mod leaves such blocks out of the replay's row (unit 11, live
  check).
