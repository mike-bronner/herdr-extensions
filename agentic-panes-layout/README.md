# Agentic Panes Layout — a Herdr plugin

Lays out a [Herdr](https://herdr.dev) workspace from a **declarative TOML file**:
tabs, panes, splits, commands, agents, and optional pane labels. Applied
automatically the moment a git worktree workspace is created, or on a keypress
for any workspace you are looking at.

With no config file, the built-in layout is this:

```
+-----------------+----------+
|                 | lazygit  |   agent    half the width
|      agent      |          |   lazygit  60% of the remaining column
|                 +----------+   shell    the other 40%
|                 | shell    |
+-----------------+----------+
```

Everything above is configurable, including the number of tabs and the number of
panes. **Pane labels are opt-in**: nothing is renamed unless you ask for it.

## Install

```sh
herdr plugin install mike-bronner/herdr-plugin-agentic-panes-layout
```

To work on the plugin instead, clone it and link the working copy by absolute
path:

```sh
git clone git@github.com:mike-bronner/herdr-plugin-agentic-panes-layout.git
herdr plugin link /absolute/path/to/herdr-plugin-agentic-panes-layout
```

Requires Herdr 0.9.0 or newer, matching the floor
[`mikebronner.project-finder`](https://github.com/mike-bronner/herdr-plugin-project-finder)
declares. Every socket method this plugin uses in fact exists at protocol 20, which
is 0.8.2, so the floor is about keeping the two plugins consistent rather than about
a feature.

### Updates

A copy installed from GitHub looks for a newer release **at most once a day**, and it
offers one in two ways:

- **A layout you start yourself** (the `apply` action or a keybinding) asks you in a
  popup after the layout is built. `u` updates and `esc` says not now. A click anywhere
  in the popup also means not now. Updating runs
  `herdr plugin install mike-bronner/herdr-plugin-agentic-panes-layout --ref <tag> --yes`,
  so the new version is pinned exactly as the first install was.
- **The automatic worktree run** never opens a popup. It adds one line to the summary
  toast it already sends, naming the release and the command that installs it.

If you say not now, you are asked again after 24 hours. The toast line also waits 24
hours after it was shown, and it keeps its own record, so it never hides the popup it
points you to.

The check runs in the background and never delays a layout. It asks GitHub for the
repository's latest release and stores the answer in `.agent-layout-update/` inside the
installed copy. A release is offered only when it is strictly newer than what you have,
by semantic-version order. A leading `v` on the tag is ignored, so an older release, the
same release, or a tag that is not a version number is never offered. Reinstalling deletes that directory, which is correct: a fresh install
has nothing waiting to offer. A run that was not given `HERDR_BIN_PATH` could not apply
an update, so it does not offer one.

**A linked working copy is never checked, offered anything, or written to.** Updating one
would replace your working tree with a published copy, so you update it with `git pull`
as before.

### Requirements

**Nothing, if a binary is published for your platform.** The plugin now downloads the
release built for it, verifies its published checksum before anything executes, and
compiles only when no verified binary can be had. A release publishes six: macOS and
Linux on arm64 and x64, and both Windows targets.

**A Rust toolchain, if you are compiling** — a linked working copy always is, and so is
any platform or commit with no published asset. No minimum version is declared, because
the number would be whatever the dependency tree currently demands rather than anything
this plugin chose; at the time of writing that tree needs **1.85**, since `herdr-plugin-kit`
pulls in crates declaring `edition = "2024"`. Herdr installs no toolchains, so this one is
yours to have.

🚨 **Windows is compile-verified and nothing more.** The release publishes assets for both
Windows targets and the manifest declares the platform, because holding the declaration
back would publish two files nobody could install. But nobody on this project has Windows
hardware: no PowerShell shim under `bin/` has ever been run or even parsed, and **neither
popup opens there at all** — a pane entry cannot be declared twice, so both run `sh`, which
Windows does not have. The confirmation before a rebuild that would close a running agent
is one of those popups, and an unaskable question changes nothing rather than destroying
anything. Treat a bug on Windows as new information rather than as a regression.

```sh
# macOS, via Homebrew
brew install rustup && rustup-init
```

`git` is used to identify a workspace's repository, at `/usr/bin/git`, which macOS
and every Linux this targets already have.

### How the binary gets built

Two mechanisms, because each covers what the other cannot.

**Installing from GitHub** runs the manifest's `[[build]]` step: `cargo build
--release`, once, during `herdr plugin install`, after the confirmation prompt and
before Herdr registers the plugin. The compile happens where you are already
looking, and Herdr reports a failure.

**Every Herdr server start** runs the manifest's first `[[startup]]` step, which is
the same build. So a linked checkout is refreshed whenever you restart Herdr, without
waiting for something to invoke the plugin. Measured as firing for a linked plugin,
not inferred.

**Everything else** is covered by `bin/launcher`, a small `sh` shim that
builds or fetches the binary when it is missing or behind, then execs it.
That is what catches a source edit while a server is already running, which no
manifest hook fires for. `[[build]]` runs on neither `herdr plugin link` nor update
— verified rather than assumed, and the evidence is in
[`docs/design.md`](docs/design.md).

All three point at the same `bin/build`, so there is one definition of how the binary
gets built. Two builds racing is safe: cargo serialises them, measured.

If you linked a working copy, **build once yourself** so your first worktree
creation is not waiting on a compile:

```sh
cd /path/to/herdr-plugin-agentic-panes-layout
cargo build --release
```

The shim does **not** assume `cargo` is on `PATH`, because Herdr's server runs
under launchd with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. It searches `CARGO`,
`$CARGO_HOME/bin`, `~/.cargo/bin`, and the Homebrew rustup prefixes, and puts
cargo's own directory on `PATH` for the build so `rustc` resolves. If it can find
neither cargo nor a built binary, it says so rather than going quiet.

## What it does

`bin/on-event` runs on **`worktree.created` and `worktree.opened`**: creating a
worktree lays it out, and so does opening one. Anything else exits at once. It hands
off to the layout binary with `--from-event`.

The binary then lays out **the workspace the event names**, read from the payload's
workspace id, whether or not it is focused. It has to: on Herdr 0.9.1, a worktree
made with the UI's `new_worktree` (prefix+ctrl+n) sends `worktree.created` about
10ms before Herdr focuses it, so the payload says `"focused": false`. One
consequence: `herdr worktree create --no-focus` sends the same `false`, so a
`--no-focus` worktree gets its layout, and its agent, in the background.

Both events act, which needed checking rather than assuming: two acting subscriptions
firing for one action would race to split the same pane. Measured on Herdr 0.9.0 that
they are disjoint — `worktree create` emits only `worktree.created` and `worktree open`
emits only `worktree.opened`. See
[`docs/open-questions.md`](docs/open-questions.md).

It then reads [`agent-layout.toml`](docs/configuration.md), picks a layout for the
project, and applies it: **one call builds a whole tab**, panes, splits and all, and
then each pane's command is typed in, the panes that asked to be labelled are
labelled, and each pane's agent is started.

Building a tab in one call is what makes it all-or-nothing. A tab arrives whole or
not at all, so a failure never leaves you half a layout to clean up by hand.

### After a server restart, commands run again

Herdr saves each pane's directory, label and agent session, but not the command this
plugin typed into it. A restored agent pane resumes its session. A restored command
pane comes back as a bare shell. No worktree event fires on a restore, so the layout
does not run again either.

So every server start, and every live handoff, runs a restore pass from the
manifest's second `[[startup]]` step. It looks at every workspace and finds each pane
that:

- sits in a tab named like a tab of the layout chosen for that workspace,
- carries a label that exactly one command pane of that layout tab carries, and
- runs no agent and has no agent session.

**Only a labelled command pane can be found.** Herdr restores the label and nothing
else that ties a pane to its layout entry, so give every command pane you want back a
`label`. The built-in layout's `lazygit` pane has no label, so it does not come back.

The pass types the command only when all three of these hold:

1. **A UI client is attached.** Herdr lays panes out at a 120 by 40 placeholder until
   one is, and a TUI started then draws at that size.
2. **The pane has its real size.** Its terminal has the rows the client's layout gives
   it.
3. **The pane's shell is idle**, alone in the foreground, on two polls in a row. While
   zsh loads its rc, `mise` and the prompt run in the shell's own process group, so the
   shell being in front is not enough.

It checks every 250ms. On every check the pane must still carry the label it was
found by. A pane relabelled during the wait, or closed and its id reused, gets
nothing. A pane that has its size but stays busy for 20 checks is left alone. If a
client never attaches, or the pane never reaches its size, the pass gives up after 5
minutes and sends nothing.

**Only a shell the current server started gets input.** A live handoff starts a new
server process and keeps every pane's shell, and an idle prompt, or one you are typing
at, looks the same as a fresh one. So the pass types only into a shell whose parent
process is the server that runs the pass. A shell that survived a handoff has another
parent, so it is left alone, however its command was first started. A real server
restart starts new shells as children of the new server, so those get the command again.
The pass first confirms that its own parent is a running `herdr ... server` process
and not process 1. It reads its parent again before each send, and stops if the
parent changed. A stop that leaves panes unrestored raises a toast that names them.

**A shell gets its command once.** The pass also records each pane's shell pid when it
sends, in `restore-sent.json` in `HERDR_PLUGIN_STATE_DIR`, and never types into a shell
it has recorded. It drops a pane from the record once no workspace lists that pane.

Every outcome is a line in `herdr plugin log list`. A toast lists only the commands
started, the give-ups, the failures and the panes a stop left unrestored. A pane left alone because it needs nothing
raises none.

A second pass started while one is still waiting stops at once, so a handoff during
the wait cannot type a command twice.

### It speaks Herdr's socket API, not the CLI

Requests go straight down `HERDR_SOCKET_PATH` as newline-delimited JSON, one
connection per request. No `herdr` subprocesses. Errors come back as a structured
code rather than as text to be pattern-matched out of stderr.

### Automatic runs are safe to repeat; explicit ones rebuild

When the `worktree.created` hook fires, the re-run guard is **tab-name based**: a
tab whose name already exists in the workspace is skipped rather than rebuilt. So a
second event is a no-op, and a run that died halfway is finished by the next one.

**Asking for the layout yourself rebuilds instead**, whether through the action, the
keybinding or the script. Asking explicitly is a statement of intent, so it
re-applies the configured layout to a tab that is already there rather than skipping
it. The hook is the one that opts into the guard, so nothing you invoke by hand needs
a flag to get the rebuild.

**A rebuild replaces the whole tab**, keeping its name. Every pane in it goes. Only
the tabs your layout names are touched: a tab it does not mention survives every
rebuild, so one keypress can never cost you a tab you were working in.

If a pane of that tab is **running an agent**, you are asked first, in a popup:

| What you do | What happens |
| --- | --- |
| `y` | Replaces the tab, agents and all, and rebuilds it clean. |
| `esc`, `Ctrl-C`, or a click anywhere in the pane | **Changes nothing at all.** |

**Only `y` acts.** A click can dismiss but can never confirm, because a stray click
destroying an agent's work is the failure the dialog exists to prevent. Any other key
does nothing and the dialog waits, which is not the same as cancelling.

**Anything that stops the question being answered also means "change nothing"**: a
popup you close, one you ignore, one that cannot be opened, an answer nobody
recognises. Those are the same class of event as a misfire, so they cost nothing, and
the run says which one happened rather than going quiet. An agent mid-turn holds work
that cannot be recovered, so silence never counts as consent.

There used to be a third answer on `n`, which kept the agent and rebuilt the layout
around it. This version cannot do that: Herdr's layout call replaces a tab wholesale
and cannot carry a running agent into the new arrangement.

A rebuild that touches no agent pane asks nothing at all and simply proceeds.

The first tab is the exception, because it is not added — it takes over the
workspace's existing tab. So it is skipped when a tab of its name exists, it takes
over the active tab when that tab holds a single pane and no agent, and when the
active tab is busy it is added as a new tab instead of being wrecked.

### What is fatal and what is not

Building a tab is fatal on failure. It happens in one call that either builds the
whole tab or leaves nothing behind, so a failure leaves things clean for a retry and
there is never a half-built tab to untangle. Once the panes exist, a failed command
or a failed label is reported and the run still succeeds: the guard means no later
run could finish the job, so reporting a built layout as a failure would help
nobody.

**A bad config file is never fatal.** It falls back to the built-in layout and
says so. See the failure table in [`docs/configuration.md`](docs/configuration.md).

## Applying the layout yourself

Useful for a plain repo, or a worktree you opened by hand, or after you have
rearranged a tab and want the layout back.

The plugin declares an **action**, `mikebronner.agentic-panes-layout.apply`, so there
are three ways to reach it and none of them needs a path:

```sh
herdr plugin action invoke mikebronner.agentic-panes-layout.apply
```

It also appears in Herdr's action menu. And this is the **recommended keybinding**,
in `~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+ctrl+l"
type = "plugin_action"
command = "mikebronner.agentic-panes-layout.apply"
```

Three reasons to prefer this over the shell form below, and the third is the real
one. There is no absolute path to get wrong. It keeps working when you move the
checkout. And a `type = "shell"` process is handed `HERDR_ACTIVE_*`,
`HERDR_BIN_PATH`, `HERDR_SOCKET_PATH` and `HERDR_SESSION` but **no
`HERDR_PLUGIN_ROOT`** — which is the entire reason the shell form needs an absolute
path. An action is given plugin context, so that requirement disappears.

Note that a plugin manifest **cannot** declare a keybinding for you: there is no
`keys` field in a plugin manifest at any version, and a `[[keys.command]]` block
placed in one is silently ignored. The binding above is yours to add once.

### The shell form still works

For invoking the script directly, or if you would rather not use an action:

```toml
[[keys.command]]
key = "prefix+ctrl+l"
type = "shell"
command = "/absolute/path/to/herdr-plugin-agentic-panes-layout/bin/launcher"
```

**The absolute path is required here**, for the `HERDR_PLUGIN_ROOT` reason above.
If you are switching from this form to the action, edit that one entry in
`~/.config/herdr/config.toml`; nothing else changes, and both forms do the same
thing.

## Finding the plugin

Both commands below are run from the plugin's checkout, and **Herdr will tell you where
that is**:

```sh
herdr plugin list
# - mikebronner.agentic-panes-layout (Agentic Panes Layout) enabled [local:/path/to/checkout]
```

The path in brackets is the plugin root. Every `bin/launcher ...` in this document
means that path plus `/bin/launcher`. If you linked the plugin yourself you already
know it; if you installed from GitHub, this is how to find it.

## Configure

Settings live in **one TOML file in Herdr's config root**, beside Herdr's own
`config.toml`:

```
~/.config/herdr/agent-layout.toml
```

That is a different place from the plugin checkout above. The config lives with Herdr's
own settings, and the plugin lives wherever you installed it.

**The file is optional.** With no file at all you get the three-pane layout shown at the
top of this page. Write one when you want something else.

### The shape

A file holds **layouts**. A layout holds **tabs**. A tab holds **panes**. One
top-level `default` says which layout to use.

Here is the built-in layout written out, ready to edit:

```toml
default = "three-pane"

[[layouts.three-pane.tabs]]
name = "agent"

[[layouts.three-pane.tabs.panes]]
agent = "claude"

[[layouts.three-pane.tabs.panes]]
split = "right"
ratio = 0.5
command = "lazygit"

[[layouts.three-pane.tabs.panes]]
split = "down"
ratio = 0.6
```

Every key on a pane is optional:

| Key | What it does |
|---|---|
| `agent` | Starts an agent of that kind in the pane. |
| `command` | One command line, typed into the pane's own shell. Flags work unquoted. |
| `split` | `right` or `down`. Required on every pane after the first. |
| `ratio` | The share kept by the pane **being split**. Omit it and you get Herdr's own default of 0.5. |
| `label` | Renames the pane. **Omit it and no rename happens at all.** A pane with a `command` needs one to get its command back after a server restart. |

### One pane block is one pane, not one split

The commonest mistake, and the natural misreading. To get **two panes** side by side,
write **two** pane blocks:

```toml
[[layouts.two.tabs]]
name = "work"

# The tab's own pane. It already exists, so this block can be empty.
[[layouts.two.tabs.panes]]

# The second pane, split out of the first.
[[layouts.two.tabs.panes]]
split = "right"
ratio = 0.5
```

A single block carrying `split = "right"` is **rejected**, because the first block
describes the tab's own pane and nothing splits that into existence.

### `ratio` sizes the pane being split, not the new one

In the built-in layout above, `ratio = 0.6` sits on the third pane and applies to the
**second**. Each pane after the first splits the one before it, and the ratio is the
share the older pane keeps. `--check` prints this back to you as `pane 2 keeps 0.6`, so
you can see which pane a number actually sizes.

### Using a different layout for a project

Scoping is done with a `[[projects]]` rule, **not** with a key on a tab or a layout:

```toml
default = "three-pane"

[[projects]]
path = "/Users/you/Developer/some-repo"
layout = "solo"

[[layouts.solo.tabs]]
name = "agent"

[[layouts.solo.tabs.panes]]
agent = "claude"
```

A rule's `path` is matched against the workspace's own directory, its checkout path,
and its repo root. So naming a repository covers every worktree of it, and naming a
plain directory such as your home directory works too. Rules are evaluated in **file
order and the first match wins**, so put narrower rules first. There is no prefix
matching and there are no globs.

### Check it before you rely on it

```sh
bin/launcher --check
```

Do this after every edit. It reports every problem, says which layouts are usable, and
prints the tabs and panes it would build. It touches nothing.

A bad file never breaks your workspace. A layout with a mistake is skipped on its own
and the others keep working, and a file that will not parse falls back to the built-in
layout. Either way the problems appear in a popup.

**[`docs/configuration.md`](docs/configuration.md) is the full reference**: every key,
how the config root is derived, what each kind of bad file does, and the measurements
behind those choices.

### A broken config is not silent

Any problem in `agent-layout.toml` opens a **popup pane listing every issue**, on the
automatic worktree path as well as when you invoke the layout yourself. Press any key
to dismiss it. It opens *after* the panes are built and nothing waits for it, so a
warning never delays your workspace.

This is a pane rather than a toast for three measured reasons. Herdr gives plugin
toasts no severity, so an error cannot look like an error. Only one toast is live at a
time. And they are rate-limited, so a list of problems would lose all but the first.
[`docs/configuration.md`](docs/configuration.md) has the measurements.

Every diagnostic also goes to stderr, which is what
`herdr plugin log list --plugin mikebronner.agentic-panes-layout` keeps.

### Check which version is actually running

```sh
bin/launcher --version
```

```
agent-layout 0.3.0 (67f7c27, built 2026-09-10T17:09:29Z)
manifest 0.3.0 at /path/to/herdr-plugin.toml
```

Three facts, because no one of them is enough. The **commit** is what catches a binary
built before your last change, which a version number cannot: this repository moves the
version only on a release commit, so a stale binary and a current manifest read the same
number. The **build time** says at a glance whether it predates your last edit. The
**manifest version** is read from disk at run time and is what Herdr itself reads, so
comparing it against the compiled-in crate version catches staleness across a release
even when git is unavailable.

When those two disagree it says so outright:

```
STALE: this binary is 0.3.0 but the manifest is 0.3.1. Rebuild it with `cargo build --release`.
```

A commit reading `unknown` means the build had no git or no repository, which is normal
for a source tarball. A commit marked `-dirty` was built from uncommitted changes to
`src`, `build.rs`, `Cargo.toml` or `Cargo.lock`, so the hash alone would misrepresent what
was compiled. Edits elsewhere do not mark it, because a modified README casts no doubt on
the binary. `-unverified` means `git status` itself failed, which is not the same as
clean.

Nothing here can fail, and each failure says which one it is:

```
manifest unreadable at /path/herdr-plugin.toml
manifest unparsed at /path/herdr-plugin.toml
manifest has no version key at /path/herdr-plugin.toml
manifest not found: set HERDR_PLUGIN_ROOT to the plugin checkout to read it
```

This is the command you reach for when everything else is broken, so every lookup
degrades to a sentence rather than an error.

### Check a config before you rely on it

```sh
bin/launcher --check
```

It prints the problems it found, the layout that would be chosen and why, and the tabs
and panes it would build. It exits non-zero when the file would not be used as written.

**It touches nothing** — no socket, no workspace, no pane. That matters because a bad
config is otherwise invisible: a file that fails to parse falls back to the built-in
layout, which still produces a plausible workspace. The only clues are a diagnostic
nobody was watching for and a layout that is quietly not the one you wrote.

Worth knowing: **one broken layout discards the whole file**, including layouts that
are correct. `--check` says so when it happens.

**The full reference is [`docs/configuration.md`](docs/configuration.md):** the
whole schema, how the config root is derived, what each failure does, and why the
file sits where it does. The config root is never hardcoded, because
`XDG_CONFIG_HOME` relocates it and a debug build of Herdr renames it.

### Upgrading from 0.2.x

The `.env` in the plugin config directory is **gone, with no fallback**, and so
are all eleven `AGENT_LAYOUT_*` variables and the `AGENT_LAYOUT_RECIPE` escape
hatch. Move your settings into `agent-layout.toml`; the table in
[`docs/configuration.md`](docs/configuration.md) says what replaced what.

If you relied on the three pane labels, add `label` keys to the block above. They
are no longer applied by default, which was the point of the release.

## Arguments

With **no arguments**, the binary lays out the focused workspace with an agent
name derived from that workspace's label. The keybinding presses it that way, so
that behaviour is fixed.

```sh
bin/launcher [--from-event] [--workspace <id>] [--agent-name <name>]
```

`--from-event` marks the automatic path. It lays out the workspace whose id
`HERDR_PLUGIN_EVENT_JSON` names, and does nothing when the payload names none. It
also opts into the tab-name guard so an existing tab is skipped. The event hook
passes it and nothing else does. It cannot be combined with `--workspace`.

`--restore` is the restore pass described in
[After a server restart](#after-a-server-restart-commands-run-again). It covers every
workspace, so it takes no `--workspace`, `--from-event` or `--agent-name`. The
manifest's `[[startup]]` step passes it. It needs `HERDR_PLUGIN_STATE_DIR` for its lock and
its send record, and refuses to run without it.

`--confirm` is how the plugin runs *itself* inside a popup: the rebuild confirmation,
or the update offer. It is declared in the manifest's `[[panes]]` block and is not for
you to type.

`--check-update` is the background release check a run starts when one is due (see
[Updates](#updates)). It is not for you to type either, and on a linked working copy
it does nothing.

`--workspace <id>` lays out the workspace with that id rather than the focused
one. "Which workspace is focused?" is the right question for the hook and the
keybinding, and the wrong one for a caller that opens several workspaces unfocused
and picks a focus target at the end.

`--agent-name <name>` starts the agent under that exact name instead of a derived
one. The name reaches Herdr **verbatim**: not lowercased, not prefixed, not
truncated. A caller that reserves distinct names across a batch of workspaces does
so precisely so `herdr agent prompt <name>` reaches each one. With several
agent-bearing panes it binds to the first, and the rest derive.

There is no flag to skip the agent, and none to point at an external script.

Every argument error is fatal and is reported **before anything is read or
changed**: an unknown flag, a flag missing its value, a flag given an empty value,
and the same flag given twice. A `--workspace` id that matches no workspace is
fatal too, rather than falling back to the focused one. That fallback would lay
out whatever you happened to be looking at, which is the accident the flag exists
to prevent.

## Waiting for the shell

`agent.start` needs the target pane at an idle prompt, and the hook fires within about
two milliseconds of the workspace existing. So the pane's shell is often still starting,
and Herdr answers `agent_pane_busy` ("is not an available shell").

The plugin **waits it out**: up to 20 attempts, 250ms apart, a 5 second budget. Those
numbers are measured rather than chosen — 250ms is one interactive shell startup on the
machine this was built for, so the common case is caught on the second attempt, and 20
of them absorbs a cold start where your rc is much slower than usual.

The wait is **bounded on purpose**. A pane held by a real editor or a running command
never becomes free, so an unbounded wait would turn a clear failure into a hang. If the
budget runs out, the message says the pane is still busy and that something is running
in it, rather than blaming a slow shell, and it quotes what Herdr said. Press the layout
keybinding once the pane is free.

`agent_not_ready` is a different outcome and is treated as success. Herdr documents
it as "the agent is blocked during startup", which means the agent did start and is
waiting at a question. On a fresh worktree that question is Claude Code's
trust-this-folder prompt.

## Tests

```sh
cargo test
```

The binary is run for real as a subprocess against a **stub socket server** in a
temporary directory. Nothing is mocked in-process and no pane is ever split. Unit
tests sit beside the code for the parts a socket cannot reach: the config schema,
project matching, and agent-name derivation.

## Documentation

The shim, the hook and the manifest carry no comments. Everything that would have
been one lives in `docs/`:

- [`docs/configuration.md`](docs/configuration.md) — `agent-layout.toml` in full:
  the schema, the config root, per-project rules, and what every kind of bad file
  does.
- [`docs/design.md`](docs/design.md) — why the code is shaped as it is. The
  entry paths, the arguments, the guard, the fatal versus non-fatal split, the
  socket transport, and the trust boundary.
- [`docs/herdr-behaviour.md`](docs/herdr-behaviour.md) — Herdr behaviour this
  plugin depends on that Herdr does not document, such as which side `ratio`
  sizes and the fact that `pane.run` is not an API method. Every entry is dated
  and attributed. **Read the measurement method there before probing anything**:
  measure in an isolated server, never the live one, or a probe split will
  rearrange the workspaces you are working in.
- [`docs/open-questions.md`](docs/open-questions.md) — decisions deliberately not
  taken yet, each with the condition that resolves it. The `worktree.opened`
  subscription is the open one.

Measurements there are dated and attributed to a Herdr version. Treat each as
"true of that version" rather than "true today".
