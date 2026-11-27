# Recent Spaces — a Herdr plugin

Keeps the spaces sidebar of [Herdr](https://herdr.dev) in most-recently-used
order, or in alphabetical order, whichever you last asked it for.

## What it does

- **Recency**, the default. Once focus rests in a workspace for the dwell (10
  seconds by default), that workspace moves to the top. Quick flicks reorder
  nothing. Each visit starts its dwell afresh.
- **Alphabetical**, by label, ignoring case. Everything below the pin is put
  back in order on every poll, so a space you drag is put back within two
  seconds.
- **The pin**: the home workspace (label `~`, configurable) stays at the top in
  both orders and is never promoted.
- One action, `toggle-order`, switches between the two. The choice outlives a
  server restart. To stop reordering, disable the plugin.
- Pairs well with [project-finder](../project-finder), which opens the
  workspaces this plugin keeps in order.

### Why it polls

- Herdr tells a plugin about a focus change only when the change came through
  Herdr's API. Focus you change by clicking or with a key reaches no event hook
  and no `events.subscribe`.
- `workspace.list` does report it, so the watcher asks every two seconds. A
  promotion lands between the dwell and the dwell plus two seconds.
- The measurements are in [`docs/herdr-behaviour.md`](docs/herdr-behaviour.md).

## Install

```sh
herdr plugin install mike-bronner/herdr-extensions/recent-spaces
```

- No Rust toolchain needed. The install downloads the watcher CI built for that
  commit and checks its SHA-256. An install at a commit CI has not published
  compiles instead.

To work on the plugin, link a checkout:

```sh
git clone https://github.com/mike-bronner/herdr-extensions.git
herdr plugin link /absolute/path/to/herdr-extensions/recent-spaces
```

### Restart the server after installing

- The watcher is a `[[startup]]` command, so it runs only when the Herdr server
  starts. Linking, enabling or `herdr server reload-config` does not start it.
- After an install, an update or a change to `[[startup]]`, run
  `herdr server stop`, then start Herdr again.
- `herdr plugin log list` shows the watcher as `running` a few seconds later.

### Update

- A GitHub install: `herdr plugin update`, which fetches the latest `main`.
- A linked checkout: `git pull`. `herdr plugin list` can show an old version for
  a linked plugin.
- Restart the server. The new watcher fetches or builds its binary, and the old
  watcher retires when the new one claims the socket.

## Where the binary comes from

The shims in `bin/` are synced from this repository's `templates/bin/`. CI fails
when one differs.

`bin/build` picks a source in this order:

1. A `BUILD_FROM_SOURCE` file in the plugin folder compiles, whatever else is
   true. Git ignores the file.
2. `--install`, which only `herdr plugin install` passes, fetches.
3. Otherwise it asks Herdr. A `github` install fetches. A linked checkout, or
   any answer it cannot read, compiles.

A fetch:

- Asks the repo's `binaries` release for `watch-<platform>-<commit>`, where
  `<commit>` is the first twelve characters of the checkout's HEAD:

  | Platform | Asset |
  | --- | --- |
  | macOS, Apple Silicon | `watch-macos-arm64-<commit>` |
  | macOS, Intel | `watch-macos-x64-<commit>` |
  | Linux, arm64 | `watch-linux-arm64-<commit>` |
  | Linux, x86_64 | `watch-linux-x64-<commit>` |
  | Windows, x86_64 | `watch-windows-x64-<commit>.exe` |
  | Windows, arm64 | `watch-windows-arm64-<commit>.exe` |

- Asks for nothing when the checkout has no GitHub origin or uncommitted
  changes to the plugin's source or the kit crates. It compiles instead.
- Checks the download against the `.sha256` beside it, and moves it into place
  only on a match.
- Falls back to compiling on every refusal: no network, a 404, an unknown
  platform or a mismatch. A compile that fails is never replaced by a download.
- Writes a `watch.download` note beside the binary.

A binary is stale, and `bin/launcher` rebuilds it, when:

- it was compiled, and anything the compiler reads is newer than it or exactly
  as old.
- it was fetched, and HEAD is no longer the commit its asset names.

When no binary can be made and an old one exists, the launcher runs it and says
on stderr that it may be stale. The Linux binaries are static musl builds.

### Windows is published and untested

- CI builds both Windows targets, so the Rust compiles there.
- The PowerShell shims in `bin/` have never run.
- The `toggle-order` action runs `sh`, so it does not work on Windows.

## Which build is running

```sh
sh bin/launcher --version
```

```
watch 0.8.1 (3d0715d, built 2026-09-11T23:55:59Z)
manifest 0.8.1 at /Users/you/Developer/herdr-extensions/recent-spaces/herdr-plugin.toml
built from source on this machine
```

- Line 1 is compiled in: version, commit and UTC build time.
- Line 2 is read from the manifest on disk.
- Line 3 says how the binary arrived. A fetched one names its asset and URL.
- A `STALE:` line follows when the binary and the manifest versions differ. It
  says to rebuild a compiled binary and to reinstall a fetched one.
- `--version` never builds and never connects to Herdr.
- The commit carries `-dirty` when the binary was compiled from uncommitted
  changes to its source or the kit crates, and `-unverified` when that check
  could not run. A README edit does not mark it.

The watcher accepts no arguments, `--version`, or `--toggle-order`, one at a
time. Anything else exits 2 with a message that names the three.

## Switching the order

```sh
herdr plugin action invoke toggle-order --plugin mikebronner.recent-spaces
```

- The running watcher picks up the new order within two seconds.
- The action prints the new order on stderr, which
  `herdr plugin log list --plugin mikebronner.recent-spaces` shows.

A plugin manifest cannot declare a keybinding. Add one to
`~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+ctrl+s"
type = "plugin_action"
command = "mikebronner.recent-spaces.toggle-order"
description = "toggle the spaces sidebar order"
```

Check it with `herdr config check` and apply it with
`herdr server reload-config`.

The choice is kept in `recent-spaces-order.json` in the plugin's state
directory, as `{"order": "alphabetical"}`. A missing or unreadable file reads as
recency. Every named session shares it.

## Configure

Every setting is optional:

```sh
$EDITOR "$(herdr plugin config-dir mikebronner.recent-spaces)/config.toml"
```

```toml
[recent]
dwell = 10
pin = "~"
```

| Key | Default | Does |
| --- | --- | --- |
| `dwell` | `10` | Seconds focus must rest before a promotion. A value that is not a number is reported and falls back to 10. |
| `pin` | `~` | Label of the workspace held at the top, matched exactly. A label no workspace carries turns pinning off. |

The same settings work as `HERDR_RECENT_DWELL` and `HERDR_RECENT_PIN`, in your
environment or in a `.env` file in the same folder.

Which value wins, first to last:

1. A variable set in the environment.
2. `config.toml`.
3. `.env`.
4. The `defaults.toml` the plugin ships.

- A missing or malformed file contributes nothing. An unknown key is reported on
  stderr and ignored.
- Settings are read when the watcher starts, so a change needs a server
  restart. The order is re-read on every poll.

## Exactly one watcher

Herdr does not stop a `[[startup]]` process when the server stops, and every
plugin command shares one pool of 32 slots. So the watcher retires itself:

- **Newest wins.** Each watcher writes a token to a claim file named after the
  socket, and exits once the token is not its own.
- **A dead server is final.** After 30 seconds without the socket, it exits.
- A watcher that cannot write its claim never polls.
- To stop it by hand, delete `recent-spaces-watcher-*.json` in the plugin's
  state directory. It leaves within one poll.
- Nothing restarts a watcher that exits. Restart the server to bring it back.

## Requires

- Herdr 0.9.0 or newer.
- On macOS and Linux, `curl` and `sha256sum` or `shasum`, which both systems
  ship. A machine with no `curl` compiles.
- A Rust toolchain only to work on the plugin, or where no binary is
  published. Today the build needs Rust 1.85 or newer.

## Tests

```sh
cargo test
cargo fmt --check
cargo clippy --all-targets -- -D warnings
```

- The suite runs the watcher against a stub Herdr server over a real Unix
  socket, with injected clocks. It runs on macOS only.
- `tests/version.rs` builds the plugin many times, so it takes most of the
  run.
- The shims are tested in `templates/`, not here.
- No Rust file carries a comment, and the suite fails when one appears.
- The repository's root CI workflow runs the suite, fmt and clippy, checks
  `bin/` against the templates, and builds all six targets.
