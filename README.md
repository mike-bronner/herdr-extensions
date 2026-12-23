# herdr-extensions

Mods, plugins and shared code for [Herdr](https://herdr.dev).

Every commit to `main` ships. There are no tagged or versioned releases.

## Mods for the Herdr app

| Folder | What it is |
| --- | --- |
| [`browser-panel`](browser-panel) | A live browser panel beside the terminal, with a Browser button in the tab bar. Three mods. |
| [`copy-indicator`](copy-indicator) | A small "✓ Copied" pill beside the pointer on every copy. |
| [`notification-badge`](notification-badge) | A Dock badge and Notification Center banners when an agent needs you. macOS only. |
| [`project-finder`](project-finder) | The app mod in `mods/project-finder`: pick git repos and worktrees from a fuzzy list and open them as spaces. |
| [`usage`](usage) | Plan usage for every Claude Code and Codex account on this computer and every connected remote, in the sidebar under the agents list. |
| [`agent-chat`](agent-chat) | Claude Code sessions as chats, run through the Agent SDK, and a pane header that switches a session between its chat and a terminal. Two mods. See below. |
| [`agent-inbox`](agent-inbox) | The sidebar's agents list as an inbox: one card for each terminal agent and agent chat, in status sections with the agents that need you on top. |
| [`close-tab`](close-tab) | Closing a space's last tab asks Close, Cancel, or Close and delete its git worktree. |
| [`glass-layout`](glass-layout) | A whole-window layout that looks like a Mac app with Liquid Glass: a frosted sidebar and top bar, opaque rounded cards, and light and dark themes that pass 4.5:1. `glass-layout/install.sh` installs it in one step, with its own `glass`, `glass-sidebar`, `side-panels` and `join-space` mods and the mods it uses from `browser-panel`, `usage`, `copy-indicator`, `notification-badge` and `close-tab`. It does not install agent-chat. |

To install a mod, give your Herdr agent the folder's address, such as
https://github.com/mike-bronner/herdr-extensions/tree/main/copy-indicator. The
agent copies the folder's mods into `~/.config/herdr-app/mods/` and runs
`herdr-app check`. The manual steps are in each folder's README.

- Herdr's mod gallery lists each folder that has a `RECIPE.md` and a
  `preview.png` as its own card.
- Mods never update by themselves. To update one, install it again.

### agent-chat

- Copy `agent-chat/mods/agent-chat` and `agent-chat/mods/agent-chat-pane`
  into `~/.config/herdr-app/mods/`, keeping their folder names, and run
  `herdr-app check` on each.
- In a layout with Herdr's `sheet-pane` header, point the pane header at
  `agent-chat-pane`.
- Add the agent-chat block, so closed chats' hosts end and a terminal pane's
  Glass header gets the **Continue in chat** button. In most layouts it goes
  in the root's `children`. In Glass it goes in the `children` of the
  `helpers` column, never the root, as
  [`glass-layout/RECIPE.md`](glass-layout/RECIPE.md) says.
- The first chat on a machine installs its host there with `npm ci`. It needs
  Node.js, `npm` and Claude Code's `claude` on the `PATH`.
- The block and every other step are in
  [`agent-chat/README.md`](agent-chat/README.md#install).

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
