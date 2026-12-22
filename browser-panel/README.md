# browser-panel

A Browser panel for [Herdr.app](https://herdr.dev). It shows the focused
terminal's [agent-browser](https://agent-browser.dev/)
session live, beside Files and Changes, so you see the page your agent works
on and can click and type in it too.

![Browser panel](preview.png)

## What it does

- Follows the focused terminal. Its session is `herdr-<terminal id>`, on that
  terminal's own machine: this computer, or a remote machine over an ssh
  tunnel.
- Starts the session when there is none. On a remote machine it starts the
  session in a Herdr terminal there, so the session keeps running, and removes
  that terminal once the start ends. It opens the project's address:
  1. the address the page was at when you last hid the panel in that Herdr
     space, or in that folder when the space is not known.
  2. a server listening from the terminal's folder.
  3. the last address used in that folder.
  4. the folder's Herd site, https when Herd holds the certificate.
  5. `APP_URL` from the project's `.env`.
  6. `about:blank`.
- Restarts a session that closes, except after a failed start, or when a
  session it started by itself ended within 30 seconds. Then it shows a
  **Start browser** button.
- Has a close button at the right end of the header, shown while the pointer
  is over the header, as on the terminal pane headers. It closes the side
  panel, the same as clicking the Browser button. In a layout with no `panel`
  node that holds the Browser block, the button does not show.
- Ends the shown terminal's session when you hide the panel, with the close
  button, the Browser button, or by switching to Files or Changes. It runs
  `agent-browser close` for the session on its own machine, which ends the
  session's daemon and Chrome. Other terminals' sessions keep running, and
  hiding only the Herdr window ends nothing. When you show the panel again, it
  starts a fresh session at the address from the list above. If the close or the
  start failed, it shows the error and waits for **Start browser**.
- Ends a terminal's session when the terminal closes, or when its workspace
  closes, on the terminal's own machine, shown or hidden. When the panel
  starts, it also ends each `herdr-<id>` session whose terminal no longer
  exists, such as one a Herdr quit or crash left behind.
  - Herdr keeps a closed terminal in its list as `finished`. The panel counts
    a finished terminal as gone.
  - It ends a session only after its terminal is missing or finished on two
    looks in a row, 4 seconds apart, so a terminal that shows as finished for
    a moment keeps its session.
  - It closes nothing on a machine it cannot see in full: before Herdr has
    loaded it, while it is disconnected, or while the terminal list fails.
  - It touches no session with another name, and no namespaced session.
- Offers an **Install agent-browser** button when agent-browser is missing.
- Has a Safari-style toolbar (Back and Forward, then an address field with
  Reload inside it), the page flush under it, and a header with the page
  title, the session and a machine chip. The session and chip show only while
  the session runs. Before it runs, and while it closes, the header shows only
  "Browser". The header matches the terminal pane headers: it takes the
  layout's pane header height, or 30px.
- Fits the page to the panel's width. This overrides any viewport the agent
  set.
- Shows the page sharp on a Retina screen, for a session the panel starts.
  Chrome renders it at 2x, and the panel draws each frame pixel as one screen
  pixel, with no upscaling. The page reports a device pixel ratio of 2, as in
  a normal browser window.
- Shares input. Clicks and scrolls go to the page. After a click in the live
  picture, keys go to the page too, and a bar says so. A click outside the
  picture gives the keys back.

## Install

This folder has three mods:

- `mods/browser`: the panel.
- `mods/sheet-tabs-browser`: a copy of Herdr 0.1.19's `sheet-tabs` tab row,
  with a Browser button after Files and Changes. Use it for a layout built on
  the sheet mods, such as Herdr's `main` layout from 0.1.19 on.
- `mods/tabs-browser`: a copy of Herdr 0.1.18's `tabs` tab bar, with the same
  Browser button. Use it for a layout whose tab bar is the older `tabs` mod.

To install, ask your agent to follow [RECIPE.md](RECIPE.md). In short:

1. Look at your layout's tab row block: `sheet-tabs` or `tabs`. Copy
   `mods/browser` and the matching clone into `~/.config/herdr-app/mods/`,
   without overwriting anything.
2. Run `herdr-app check` on each one.
3. Change your own layout with `tools/add-browser.js`, from this folder in a
   clone of this repo. It needs Node.js, and was tested on Node.js 24.20.0.
   It prints the layout with each tab row pointed at its clone
   (`sheet-tabs` to `sheet-tabs-browser`, `tabs` to `tabs-browser`) and a
   `browser` block added to `panel-body`. Use the blocks in RECIPE.md's
   install steps 5 and 6. They keep a backup, check the output, show the
   diff, and only then copy the new layout over the old one.

- Never redirect the output onto the layout file itself. The shell empties
  the file first.
- After the switch, each space's remembered panel resets once, because each
  mod keeps its own storage.

## sheet-tabs-browser options

- **Keyboard.** Every control in the tab row works by keyboard, in every
  style. Give the row the keyboard with **Focus tab row** in the command
  palette, or with `pane.go` up from the pane below.
  - Tab and Shift-Tab move between the groups: Show sidebar, the tabs, the
    panel buttons, the window buttons.
  - Left and Right move inside a group.
  - Enter and Space press the focused control.
  - Escape gives the keyboard back to the pane below.
  - The focused control shows a ring in the theme's accent color. The ring
    shows only while the keyboard is in the row. In the toolbar style the
    ring is a 4px halo outside the control, in the theme's `halo` color when
    the theme has one (the Glass themes do), else in `accent`. The control
    does not move when the halo shows, and the controls sit 4px apart, so a
    filled neighbour never covers part of the halo.
  - In the sheet style, the active tab sits on the program's own background,
    or on the theme background. When the accent is below 3:1 against that
    background, the ring on the tab and its close button turns black or
    white, whichever contrasts more.
  - When the theme's `background` is translucent, as in the Glass themes,
    both styles paint the theme's `surface` wherever they would paint
    `background`: the active tab and the ink of the `!` badge.
- **Toolbar style.** Set `"style": "toolbar"` in the block's props:
  `"content": { "mod": "sheet-tabs-browser", "props": { "style": "toolbar" } }`.
  - The space name and a subtitle sit on one line at the leading edge, in a
    capsule that looks like the tab capsule. The subtitle counts the tabs,
    the tabs that need you and the working tabs.
  - When the layout has a node with the id `sheet`, as Glass does, the row
    starts at the sheet's left edge, so the heading, or the Show sidebar
    button when the sidebar is hidden, lines up with the sheet. On macOS it
    still stays clear of the window buttons.
  - The heading shows the whole space name. It grows until it ends two gaps
    before the tab capsule and never moves the capsule off center.
    When room runs short, the subtitle shortens or goes first, then the name.
  - The tabs sit in a capsule that scrolls when they do not fit. Each tab
    shows its status as a shape: a spinner while working, a `!` badge when it
    needs you, a check when done.
  - The capsule is centered over the sheet when there is room, and follows
    it as the sidebar or a side panel opens, closes or changes width.
    Without a `sheet` node it is centered on the window. When there is no
    room it stops beside the title or the buttons, never over them.
  - Files, Changes and Browser are icon buttons with no visible text. Each
    has a spoken label and a tooltip. The shown panel's button has a dot
    under its icon.
  - As the row narrows, the title goes first, then the panel buttons.
  - Without the prop, or with any other value, the row keeps the sheet style.
- **No Show sidebar button.** Set `"restore_sidebar": false` in the block's
  props when another mod brings the hidden sidebar back, as the Glass
  sidebar's drawer does. In both styles the row then draws no Show sidebar
  button and the keyboard skips it. In the toolbar style the heading then
  starts at the sheet's left edge.
- **Side panels from another mod.** When the layout also places a block that
  runs the `side-panels` mod, as Glass does, the tab row draws no panel
  buttons and no window buttons in either style. It leaves the panel, each
  space's panel choice and the window buttons to that mod, which draws the
  window buttons last in the row. Tab from the row's last group gives the
  keyboard to that mod's first group, and Shift-Tab from its first group to
  that mod's last group. When that mod gives the keyboard back, Tab lands
  on the row's first group, Show sidebar included, and Shift-Tab on its last
  group. Glass ships the mod in
  `glass-layout/mods/side-panels`.

- **Close tab dialog.** When `~/.config/herdr-app/mods/close-tab/main.js`
  exists, the last tab's close button opens the `close-tab` dialog, and a
  right press on a tab opens the `close-tab-menu` menu, whose Close does the
  same. The dialog can also delete the space's git worktree. Without that
  file, both work as before. `close-tab` ships in
  [`close-tab`](../close-tab).

## browser options

- **Bare.** Set `"bare": true` in the block's props when the layout already
  frames the panel, such as a rounded card:
  `"content": { "mod": "browser", "props": { "bare": true } }`.
  - The panel draws no border, radius or background of its own, so the card
    is the only frame.
  - The page's bottom corners take radius 11, which fits inside a card of
    radius 12 with a 1px border line.
  - Without the prop, or with any other value, the panel keeps its own
    frame.

## What it runs, reads and connects to

- **Runs programs** on the terminal's machine: `agent-browser`, `sh` scripts
  for session discovery and address detection, and `ssh` tunnels for remote
  terminals. On a remote machine, `agent-browser open` runs through
  `hc run --on <machine>`. `agent-browser close` runs only when you hide the
  panel, with its close button or otherwise, or a terminal is gone.
  `hc ls --all --json` lists the terminals every 4 seconds. `brew` or `npm`
  installs run only when you click Install.
- **Reads** only the `APP_URL` line of a project's `.env`. To find the
  address it also reads Herd's config and site folder names,
  `public/hot`, agent-browser's session files, and which folder each
  listening server runs in.
- **Keeps** two address lists in the mod's local storage on this computer:
  the last address per folder, without its query or fragment, and the address
  you hid the panel at per Herdr space, whole, query and fragment included.
- **Writes** live frames to `~/.config/herdr-app/mods/browser-frames/`. Each
  is deleted after use, leftovers are swept after 6 minutes, and a
  `CACHEDIR.TAG` marker stays there. ssh logs go to
  `~/.config/herdr-app/data/browser/` and are deleted after each tunnel
  starts or fails.
- **Connects** only to 127.0.0.1. For a remote terminal, `ssh` connects to
  that machine and forwards its 127.0.0.1. The browser itself loads any page
  it is sent to, and an install downloads agent-browser and Chrome for
  Testing.

## For agents

Agents drive the panel's session with `agent-browser --session
"herdr-$HC_TERMINAL_ID"`. See
[skills/herdr-browser/SKILL.md](skills/herdr-browser/SKILL.md) for the rules
and a snippet for a project's `AGENTS.md`.

- Set a viewport with the scale 2, as in `agent-browser --session
  "herdr-$HC_TERMINAL_ID" set viewport 1280 800 2`. A bare `set viewport W H`
  drops the page to a device pixel ratio of 1.

## Limits

- A session the panel did not start, or one that ran before this version,
  streams 1x frames. The panel shows it correctly, but soft on a Retina
  screen. Close the panel with the header's close button, then show it
  again. The panel ends that session and starts a fresh one at 2x.
- Chrome will not make its window narrower than 500px. The panel handles this
  by drawing only the page part of the frame and sending the viewport again,
  at 2x and at 1x.
- Tested with Herdr 0.1.18 and agent-browser 0.44.0. `sheet-tabs-browser`
  passes `herdr-app check` on Herdr 0.1.19 and 0.1.21.
- Forward is never dimmed.
- The tab row clones must be redone by hand after Herdr updates `sheet-tabs`
  or `tabs`. Each clone's `mod.json` records, in `cloned_from`, the mod and
  version it was cloned from.

## Tests

The tests cover the pure modules, the view's logic and the layout tool. They
need Node.js, and stub Herdr's modules, so Herdr is not needed.
`test/layout.test.js` passed on Node.js 24.20.0.

```sh
npm test
```

Run one file with `node --test test/layout.test.js`.

## License

- MIT, copyright 2026 Mike Bronner. See [`LICENSE`](../LICENSE).
- The code adapted from deevs-herdr-kit, named under Credits, keeps its own MIT
  license and copyright line in `mods/browser/LICENSE-deevs-herdr-kit.txt`.

## Credits

Parts of `mods/browser` (the session discovery, stream, frames, input and ssh
tunnel code) are adapted from the agent-browser mod in
[deevs-herdr-kit](https://github.com/DeevsDeevs/deevs-herdr-kit), under its
MIT license. `mods/browser/LICENSE-deevs-herdr-kit.txt` lists the files and
holds that license.
