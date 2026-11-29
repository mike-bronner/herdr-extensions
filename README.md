# herdr-extensions

Mods, plugins and shared code for [Herdr](https://herdr.dev).

Every commit to `main` ships. There are no tagged or versioned releases.

## Mods for the Herdr app

| Folder | What it is |
| --- | --- |
| [`browser-panel`](browser-panel) | A live browser panel beside the terminal, with a Browser button in the tab bar. Two mods. |
| [`copy-indicator`](copy-indicator) | A small "✓ Copied" pill beside the pointer on every copy. |
| [`notification-badge`](notification-badge) | A Dock badge and Notification Center banners when an agent needs you. macOS only. |
| [`project-finder`](project-finder) | The app mod in `mods/project-finder`: pick git repos and worktrees from a fuzzy list and open them as spaces. |
| [`usage`](usage) | Plan usage for every Claude Code and Codex account on this computer and every connected remote, in the sidebar under the agents list. |
| [`agent-chat`](agent-chat) | A chat view of Claude Code sessions, and a pane header that switches between a terminal and its chat. Two mods, with a Claude Code plugin. See below. |

To install a mod, give your Herdr agent the folder's address, such as
https://github.com/mike-bronner/herdr-extensions/tree/main/copy-indicator. The
agent copies the folder's mods into `~/.config/herdr-app/mods/` and runs
`herdr-app check`. The manual steps are in each folder's README.

- Herdr's mod gallery lists each folder that has a `RECIPE.md` and a
  `preview.png` as its own card.
- Mods never update by themselves. To update one, install it again.

## Plugins for Herdr in the terminal

| Folder | What it is |
| --- | --- |
| [`project-finder`](project-finder) | The TUI picker for git repos and worktrees. |
| [`recent-spaces`](recent-spaces) | Keeps the spaces sidebar in most-recently-used or alphabetical order. |
| [`agentic-panes-layout`](agentic-panes-layout) | Lays out a workspace from a TOML file: tabs, panes, commands and agents. |

```sh
herdr plugin install mike-bronner/herdr-extensions/<folder>
herdr plugin update
```

- `herdr plugin update` fetches the latest `main`.
- The install downloads a prebuilt binary from the `binaries` release, which CI
  publishes for the tip of `main`. No Rust is needed.
- An install at a commit CI has not published compiles from source, and needs
  Rust.

## agent-chat

- The mods: copy `agent-chat/mods/agent-chat` and
  `agent-chat/mods/agent-chat-pane` into `~/.config/herdr-app/mods/`, then run
  `herdr-app check` on each. Point your layout's pane header at
  `agent-chat-pane`, and merge `agent-chat/keys.json` into your keys. Open
  the chat from the command palette with **Agent chat**.
- The Claude Code plugin, `herdr-agent-chat`, hands questions, final messages
  and transcript locations to the mod. Install it from this repo's marketplace:

  ```sh
  claude plugin marketplace add mike-bronner/herdr-extensions
  claude plugin install herdr-agent-chat@herdr-extensions
  ```

  To update it to the latest `main`:

  ```sh
  claude plugin marketplace update herdr-extensions
  claude plugin update herdr-agent-chat@herdr-extensions
  ```

## Shared code

- [`crates`](crates): `herdr-plugin-kit`, the Rust crates the three plugins
  build against.
- [`templates`](templates): the `bin/` shims synced into every plugin.
- [`codegen`](codegen) and [`tools`](tools): the wire-type generator and the CI
  helpers.
- [`SCOPE.md`](SCOPE.md): the kit's specification.
- `justfile`: `just test` and `just check` run the kit's suites.

## License

MIT. See [LICENSE](LICENSE).
