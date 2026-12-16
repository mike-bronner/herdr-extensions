# glass-layout

A layout for [Herdr.app](https://herdr.dev) that looks like a Mac app with Liquid Glass. The sidebar and the top bar are frosted glass over the desktop. The panes, the side panel and the pull requests sit on opaque, rounded cards. It has a light and a dark theme, and every text color passes 4.5:1 in both.

![Glass, light](preview.png)

![Glass, dark](preview-dark.png)

The previews show made-up spaces, agents and pull requests. The glass was composed over a blurred wallpaper, because a Herdr screenshot does not capture the desktop behind the window.

## What is in the folder

- `layouts/glass.json`: the layout. Settings names it "Glass".
- `layouts/glass.svg`: the small picture Settings shows for it.
- `themes/glass-light.json` and `themes/glass-dark.json`: the two themes. The layout picks one by the system's light or dark mode.
- `RECIPE.md`: the brief to build the layout from scratch, with every size and color.
- `test/`: checks that the layout keeps every function and that both themes pass WCAG contrast. Run `node --test` in this folder.

The layout has no mods of its own. It uses the same mods as Mike's "mine" layout, so it keeps every function: spaces, agents, usage, tabs, files, changes, the browser panel, pull requests, desktop notifications, the Dock badge, the copy indicator, the machine picker and settings in the footer, and search.

## Install

Your Herdr agent can install it for you. Give it this folder's address,
https://github.com/mike-bronner/herdr-extensions/tree/main/glass-layout.

1. Clone the repo:

   ```sh
   git clone https://github.com/mike-bronner/herdr-extensions.git
   ```

2. Make sure each mod the layout uses is in `~/.config/herdr-app/mods/`:
   - `sheet-side`, `files` and `changes` ship with Herdr.
   - `agent-inbox` from [`agent-inbox`](../agent-inbox). The agents list asks for its source-list style, which needs a copy of `agent-inbox` that has it.
   - `sheet-tabs-browser` and `browser` from [`browser-panel`](../browser-panel). The top bar asks for its toolbar style, which needs a copy of `sheet-tabs-browser` that has it.
   - `usage` from [`usage`](../usage).
   - `agent-chat-pane` from [`agent-chat`](../agent-chat).
   - `copy-indicator` from [`copy-indicator`](../copy-indicator).
   - `desktop-notifications` from benjaminsicard's [herdr-mods](https://github.com/benjaminsicard/herdr-mods), and the earlier `dock-badge` mod. [`notification-badge`](../notification-badge)'s `agent-alerts` does both: to use it, replace those two blocks in the layout with one `agent-alerts` block.
   - `branch-pr`, the Pull requests card. It is not in this repo. Without it the card has nothing to show.
3. Copy the layout and the themes. `cp -n` leaves a file that is already
   there as it is. If one of these names is taken, compare the two files
   before you replace anything.

   ```sh
   cp -n herdr-extensions/glass-layout/layouts/glass.json herdr-extensions/glass-layout/layouts/glass.svg ~/.config/herdr-app/layouts/
   cp -n herdr-extensions/glass-layout/themes/glass-light.json herdr-extensions/glass-layout/themes/glass-dark.json ~/.config/herdr-app/themes/
   ```

4. Check each mod with `herdr-app check ~/.config/herdr-app/mods/<name>`.
5. Switch to it with `herdr-app do layout.switch '{"name":"glass"}'`, or pick "Glass" in Settings. Make sure `herdr-app status` lists no errors.

Your own layout stays as it was. `ctrl-shift-l` switches back. To remove Glass, delete the four files.
