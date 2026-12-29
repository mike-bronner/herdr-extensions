# Agent alerts for Herdr

A [Herdr](https://herdr.dev) mod for macOS that tells you when an agent needs you. It puts the count on Herdr's Dock icon and sends banners to Notification Center, with Herdr's icon on each one.

![Agent alerts](./preview.png)

The preview shows a light-mode `Claude Code needs you` banner, a dark-mode `Codex finished` banner, and Herdr's Dock icon with a badge of 2. It is an illustration with made-up project names, drawn from Herdr's app icon, not a screen capture.

- **Dock badge:** the number of top-level agents and agent chats that need you, in status `blocked`, or that are done and you have not looked at yet, in status `done`. Each counts once. A done agent leaves the count when you look at it and Herdr turns it `idle`. A done chat leaves the count only when its turn is marked as seen, and only the agent-chat block and the `agent-chat-pane` header do that, while the chat's pane has focus in the active window. Without either one in the layout, a done chat stays on the badge. It refreshes every 2 seconds and goes away at zero.
- **Needs you:** a banner when a top-level agent turns `blocked`, or first shows up already `blocked`, while Herdr's window is not active.
- **Finished:** a banner when an agent stops working while Herdr's window is not active.
- **Herdr active:** no banners of either kind. Herdr shows its own toast then. An alert that comes up while Herdr is active is dropped. It does not post later when you switch away. An agent that still needs you stays on the Dock badge.
- **Agent chats:** an `agent-chat` pane counts and alerts like a terminal agent. Its status comes from the chat's host terminal, which has no pane of its own. The banner reads `Agent chat needs you` or `Agent chat finished`. A chat counts once, even when its host also shows as an agent or two panes show it.
- **Sub-agents:** never count and never alert.
- **At start:** agents that already need you count on the badge but get no banner.
- **Banner text:** for example `Claude Code needs you`, then `api › Tab 2`, then the conversation title. No images.
- **Click:** shows that agent in Herdr. For a chat, it shows the chat's pane.
- **Dock click:** when a click on Herdr's Dock icon brings Herdr to the front while an agent or chat needs you, Herdr shows the first one that needs you, in the order the Glass sidebar's Needs you section shows them. Without the Glass sidebar, the order is Herdr's space, tab and pane order. When none needs you, Herdr shows the first done one, in Herdr's space, tab and pane order. When none needs you and the pane you come back to holds a done one, nothing moves. When nothing is on the badge, nothing moves. The mod picks the target from the state at the moment Herdr comes forward. It follows the activation within about half a second.
- **Focus:** every other way back to Herdr keeps the pane you were on: Cmd-Tab, a click on Herdr's window, a banner click, and another app's window or popup closing. A Dock click while Herdr is already in front moves nothing either. When the mod is not sure that a Dock click brought Herdr forward, it moves nothing.
- **Removal:** when the agent's status changes again, or the agent closes, its banner leaves Notification Center. A chat's banner also leaves when the chat moves to another pane, so a click never leads to a pane that is gone.
- **Icon:** a dark tile with Herdr's ram in light mode, Herdr's ivory icon in dark mode.
- **Herdr window:** unchanged. The mod's block has no height and shows nothing.

The idea comes from benjaminsicard's [desktop-notifications](https://github.com/benjaminsicard/herdr-mods) mod. This mod is a separate build with its own code.

## What it runs

It runs programs. It makes no network requests and writes no files. From Herdr it reads the lists of agents, terminals, panes and spaces, the shared `agent-chat.hosted` and `glass-sidebar.needs-you` records, the window state, and the focus when Herdr comes to the front. The only Herdr command it runs itself is `agent.focus` or `pane.focus`, after a Dock click.

- The two notifier copies in its folder, when you have built them.
- `terminal-notifier` from Homebrew, when installed.
- `/usr/bin/defaults`, to read whether macOS is in dark mode.
- `/usr/bin/open`, to make macOS ask for permission the first time a copy is refused.
- `/usr/bin/which`, to find `herdr-app`.
- `/usr/bin/osascript`, when nothing else posted the banner, and each time Herdr comes to the front, to tell a Dock click from other ways back. That check reads the time since the last mouse press, key press and modifier change, the pointer's place, the Dock's settings and kept and recent apps, the running apps, the app in front, and the Dock's window while it shows. It needs no macOS permission.
- `herdr-app`, when you click a banner.

The Dock badge itself runs no programs. It uses Herdr's own `setBadge`.

## Install

Your Herdr agent can install it for you. Give it this folder's address, `https://github.com/mike-bronner/herdr-extensions/tree/main/notification-badge`, or the mod's page on https://herdr.dev/mods.

To do it yourself, first make sure `~/.config/herdr-app/mods/agent-alerts` does not exist yet. If it does, compare the two folders before you replace anything. Then run:

```sh
git clone https://github.com/mike-bronner/herdr-extensions.git
cp -R herdr-extensions/notification-badge/mods/agent-alerts ~/.config/herdr-app/mods/agent-alerts
herdr-app check ~/.config/herdr-app/mods/agent-alerts
```

Keep the folder name `agent-alerts`. The mod finds its notifier copies there.

This mod replaces the earlier `dock-badge` mod. If you installed `dock-badge`, delete its folder and its block from your layouts. Both set the same badge.

When Herdr first finds the mod, it adds the mod's block to the layout on screen and to no other. Paste this block into each other layout you use:

```json
{ "type": "block", "content": { "mod": "agent-alerts" }, "size": { "px": 0 } }
```

Adding the block changes the layout file. Herdr adds new nodes at the top and moves the old top node under them. Four settings only work on the top node: `titlebar`, `traffic_lights`, `terminal_padding` and `background`. They stay on the old node, the one with `"id": "root"`, and stop working there. Open the layout file and move them to the new top node.

## Build the notifier copies

The mod works without this step. Banners then come from `terminal-notifier` or AppleScript, with their icons.

For Herdr's icon on the banners, build two copies of Homebrew's `terminal-notifier` on your Mac:

```sh
brew install terminal-notifier
sh ~/.config/herdr-app/mods/agent-alerts/make-notifier.sh
```

The script makes `HerdrNotifier.app` and `HerdrNotifierDark.app` in the mod's folder. It gives each one its own bundle id, name and icon, and signs it locally. The ivory icon is copied from `/Applications/Herdr.app`. The dark icon is built from `herdr-dark.svg`. Run `make-notifier.sh ivory` or `make-notifier.sh dark` to rebuild one.

The repo does not ship the copies. They are binaries made from another project, and their signatures belong to the Mac that built them.

The first time a copy is not allowed to notify, the mod launches it once so macOS asks you. Allow it, or change it later in System Settings, Notifications, under Herdr Notifier and Herdr Notifier Dark.

## Limits

- macOS only. On other platforms the mod does nothing.
- A layout without the mod's block gets no badge and no banners.
- AppleScript banners cannot be removed, and clicking one does not show the agent.
- When `herdr-app` is not on your PATH, clicking a banner only brings Herdr forward.
- macOS does not tell a mod why Herdr came to the front, so the mod works out a Dock click from what it can read about a third of a second later: a mouse press in the second before Herdr came forward, no key press or modifier change after it, the Dock showing on one screen, and the pointer still within a tile's depth of that Dock's edge and near where Herdr's own icon must be. The mod places Herdr's icon from the Dock's settings and the running apps: in its own slot when Herdr is kept in the Dock, or anywhere in the section of recent and running apps when it is not, give or take half a tile. It does not know where the press was, only where the pointer is now. It cannot see which Dock icon was clicked, so a click on another Dock item that hands the front back to Herdr, such as closing Launchpad with its own Dock icon, also counts. A click on another icon close to Herdr's, or in the same section of recent and running apps, can count too. A click followed at once by a move off the Dock, a Dock whose tile size or items macOS has not stored, and a Dock that shows only running apps, do not count, and then nothing moves. Minimized windows, which the Dock draws as extra tiles, a full Dock that macOS shrinks below the set tile size, and magnification can shift Herdr's icon past that tolerance. Then a real Dock click does not count, and nothing moves.
- Banner text loses any `[`, `(`, `{`, `"`, `<`, `-`, `\` or spaces at its start. terminal-notifier cannot read a value that starts with most of them. A title such as `[WIP] login` shows as `WIP] login`.

## Tests

```sh
node --test tests/*.test.mjs
```

To build the mod again from a description, read [RECIPE.md](RECIPE.md).

## License

MIT. See [LICENSE](../LICENSE).

`herdr-dark.svg`, and the icon `make-notifier.sh` builds from it, use the ram from [Herdr's logo](https://github.com/herdrdev/herdr/blob/HEAD/assets/logo.svg). Herdr is licensed under the [Apache License, Version 2.0](https://www.apache.org/licenses/LICENSE-2.0). The colors are changed. See [NOTICE](mods/agent-alerts/NOTICE).
