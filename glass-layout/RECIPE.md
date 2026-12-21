# Glass

Mike's Herdr window restyled as a Mac app with Liquid Glass. The sidebar and the top bar are frosted glass that shows the desktop through it. The panes, the side panel and the pull requests sit on opaque, rounded cards. Light and dark each have their own theme. Every text color passes 4.5:1 on the cards in both. Text on the glass is not checked, because the glass is strongly translucent and its contrast depends on the desktop. It runs the mods of the "mine" layout except `agent-chat-pane`, plus its own `glass` mod for the parts that belong to the layout, and its own `glass-sidebar` mod for the left sidebar. Today the `glass` mod draws the pane headers. Without `agent-chat-pane`, a chat pane's header shows a status or a Chat | Terminal switch only when a chat mod publishes one to it. The look comes from the layout, its two themes and the `glass` mod, plus a small fallback in three of the other mods: they paint `surface` where they would paint the clear `background`.

![Glass](preview.png)

The preview shows the light theme. `preview-dark.png` shows the dark one. Both are screen captures of a live test window with made-up spaces, agents and pull requests, so the glass is real: another window sat behind it, and the sidebar and the top bar show it blurred.

## What you see

Left to right, top to bottom. Every color is a theme color by name, so light and dark follow the system.

- **The window:** no system title bar. The macOS window buttons sit at 12, 16. The window blurs the desktop behind it. The root paints `canvas`, which is clear, and each glass area paints `chrome` once: the sidebar's top and list, and the work column.
- **Sidebar, 268px**, on glass, from this folder's `glass-sidebar` mod. It lists panes, not spaces and agents, and has no Spaces or Agents list. README.md's "The sidebar" says what each part does.
  - **Top, 46px:** one capsule of four 30 by 28px icon buttons, 4px apart, after the macOS window buttons: collapse, the command palette, Settings and the computer. The capsule is the side panel buttons' capsule: `raised`, a 1px `border` line and the small shadow. The button that has the keyboard shows the `halo` ring outside it. Dragging the row moves the window.
  - **List:** the inbox of panes that are not idle, under the headings Needs you (in `blocked`), Working and Done; then Idle, one soft rounded `hover` card per repo with the repo's colored letter mark and name on top and a line per checkout, the main checkout first with a dot, then each worktree with a branch glyph and its branch, each with its idle count and folding to show its idle panes; panes outside a repo get one card for their space; then the usage rings. Inbox rows have two lines and a subtle rounded `hover` fill, and the second line is the repo mark, the repo name, a dot or a branch glyph, and the branch. The selected pane's row is white, the fill of the selected tab. Each account's mark is two rings around the provider's logo, with no text beside it: the inner ring, a 28px circle, for the 5-hour session, and the outer ring 2.5px outside it for the week, so the mark is 38px across. Each ring is a faint track and an arc in the usage colour of its own figure, drawn as short segments along its circle. An account with only one window, or neither, shows one 28px ring.
- **The rail**, while the sidebar is collapsed: the collapse button resizes the `sidebar` column to 76px on macOS, 44px elsewhere, Herdr's fold widths. The same two blocks on the same `chrome` glass draw it, with no panel, frame or shadow. The top block draws nothing, so the window buttons keep the row. The list block draws, centered, the four controls upright with expand on top, a 36px tile per inbox pane with its status mark and its repo mark at its lower corner, plus a branch glyph in a worktree, a small card per repo with its 28px mark and one bar per checkout, darker while that checkout has a pane in the inbox, and the panes of its unfolded lines, and the usage marks at the bottom, 38px at most so they fit the 44px rail. Labels hide; each icon keeps its spoken label and tooltip. **Focus sidebar** in the palette (`glass-sidebar.keyboard`) gives the rail the keyboard: Up and Down walk the controls and icons, Enter or Space presses, Right and Left fold, Escape leaves. The focused icon shows the `halo` ring. The column counts as collapsed while it is shown and narrower than 160px.
- **The hover overlay**: hovering the rail opens `glass-sidebar` with `{part: peek}` through `openOverlay`, `kind: "window"`, `frame: "none"`, at the window's top left, 268px wide and the window's full height. A window overlay takes no keyboard. It draws the open sidebar's top row and list on `surface` at 95% (`f2`), since the window blur only reaches what is behind the window. It closes itself when the pointer leaves it or moves past 268px, on a press outside it, and once the sidebar is open. The panes keep their size.
- **Top bar**, on glass: an 11px strip, then a 42px row of two blocks. Dragging the strip or an empty part of either block moves the window. All three capsules, the heading, the tabs and the side panel buttons, sit 15px below the window's top edge and 6px above the cards.
  - **Tabs**, in sheet-tabs-browser's toolbar style: the space name and a status subtitle in a capsule of their own, the tabs and New tab. The tab capsule centers over the sheet, and follows it when the sidebar or a side panel opens, closes or changes width, because every block beside the sheet and the toolbar has a fixed width that the toolbar counts. The heading capsule starts at the sheet's left edge, with the sidebar open or a rail, unless the macOS window buttons need that room. The toolbar block sets `"restore_sidebar": false`, so the top bar draws no Show sidebar button: the rail's expand button brings the sidebar back.
  - **Side panel buttons, 162px**, from this folder's `side-panels` mod: Files, Changes, Browser and Pull requests as 32px icon buttons 4px apart in one capsule, with 12px of glass after it. The four buttons are one group and share one card: a press opens the card on its panel or switches the open card to it, and a second press on the open one closes the card. The open button shows the fill that sheet-tabs-browser gives the selected tab: the theme's `background`, or `surface` when that `background` is translucent, as it is in Glass. Its icon is in `accent`, with no mark under it. The button that has the keyboard shows the focus halo: a 4px ring in `halo` outside the button, the ring the tab row draws, so no button moves. The 4px between buttons is as wide as the ring, so the open button's fill or a hovered button never covers part of it. Like the selected tab, it keeps that fill under the pointer, and only the closed buttons show `hover`. On Windows and Linux the mod also draws Minimize, Maximize and Close after the capsule, last in the top bar and last in Tab order, and widens its block once to fit them. Tab past its last group runs `sheet-tabs-browser.focus-first`, and Shift-Tab before its first runs `sheet-tabs-browser.focus-last`, so the cycle reaches every group of the tab row. sheet-tabs-browser draws no panel buttons and no window buttons when the layout places this mod. Each space's panel choice lives in this mod's `localStorage`, which Herdr keeps per mod. The choices used to live in sheet-tabs-browser's, so after the update to this mod each space's saved panel resets once.
- **The sheet**, an opaque card on `surface`, radius 12, a 1px `border` line and a small shadow. 3px of glass sits above it, 10px to its right and 10px under it.
  - **Panes:** the active tab's panes, 4px apart and with no inset from the card's edge, so a focused pane's halo reaches the card's 1px `border` line. Each has radius 11, the card's 12 less that line, so their corners nest inside the card's. A lone pane is framed the same way. The sheet, the pane and the pane's 4px resting border all paint the same opaque `surface`. The focused pane's border turns `halo_surface`, a frosted pale blue, at the same 4px, so it follows those corners and a focus move never resizes a terminal. A lone pane shows no halo, because the frame sets `focus_lone: false`. Other panes fade by 15%. Each pane, terminal or chat, has a 32px header from the `glass` mod: the program icon, the name, the folder and branch, a terminal pane's status (a chat pane has none), and on hover the split right, split down, zoom and close buttons. It draws the controls other mods publish for that pane through the shared store ahead of any status, as README.md's "Header controls from other mods" describes. A 1px `border` line runs along the header's edge that faces the terminal, the bottom edge for a header on top. It is one edge only, so it meets the pane's straight sides and never its rounded corners.
- **Side panel, 368px** (280 to 900), its own opaque card beside the sheet, after a 10px glass gap, open on Pull requests at first: Files, Changes, Browser or Pull requests, one at a time in one stack. A switch between them only picks the stack child, so the card keeps its width and the sheet never resizes. The gap is a grip block, `side-panels` with `grip: true`. While the pointer is over the gap or dragging, it draws a short, rounded, vertically centred bar in `foreground` and shows the left-right resize cursor. At rest the gap is plain glass. Drag it to resize the card within 280 to 900px. The one width serves all four panels, and Herdr keeps it across restarts. The card paints `surface`, radius 10 and the small shadow. branch-pr draws its own 1px `border` line at radius 10, and Files, Changes and Browser run bare inside a block that carries the same line and radius, so each panel has one frame.
- **Usage, desktop notifications, Dock badge and copy indicator:** blocks of no size at the end of the root. The usage block runs `usage` with `headless: true`: it asks every machine and shares the figures the sidebar's rings draw.

### Themes

`themes/glass-light.json` and `themes/glass-dark.json`. The glass is `chrome` at 40% alpha in both, so the blurred desktop shows clearly through the sidebar and the top bar. The tab capsule is `raised` at 50% alpha. `canvas` and `background` are fully clear. Everything that holds content is opaque and painted with `surface`.

| Color | Light | Dark |
| --- | --- | --- |
| `chrome` (glass) | `#f2f2f466` | `#26262a66` |
| `surface` | `#ffffff` | `#1c1c1e` |
| `background` (clear) | `#ffffff00` | `#1c1c1e00` |
| `popover` | `#ffffff` | `#2c2c2e` |
| `raised` | `#ffffff80` | `#3a3a3e80` |
| `hover` / `selected` | `#0000000d` / `#0000001a` | `#ffffff12` / `#ffffff21` |
| `border` / `input` | `#0000001a` / `#00000029` | `#ffffff1f` / `#ffffff2e` |
| `foreground` | `#1d1d1f` | `#f5f5f7` |
| `muted`, `dim`, `idle`, `unknown` | `#545459` | `#bfbfc3` |
| `accent`, `solid`, `ring`, `done` (dark `#8ec4ff`) | `#0052ac` | `#8dc4ff` |
| `halo` (focus halo on glass) | `#0052ac8f` | `#8dc4ff80` |
| `halo_surface` (focus halo on a pane) | `#7f9cc459` | `#d0e3fa6b` |
| `accent_foreground`, `solid_foreground` | `#ffffff` | `#0b1220` |
| `working` | `#794b00` | `#f0c060` |
| `blocked` | `#a51f18` | `#ffa9a1` |
| `terminal_foreground` | `#25272c` | `#e3e3e6` |

Terminal background, foreground, selection and cursor: light `#ffffff`, `#1d1d1f`, `#cfe0fa`, `#1d1d1f`; dark `#1c1c1e`, `#f5f5f7`, `#2f4466`, `#f5f5f7`. The 16 ANSI colors are in the theme files.

## How it behaves

The mods do the work, so they behave as their own folders describe. What the layout adds:

- **Agent status** shows in the sidebar and the tab bar as each mod draws it: working in `working`, needs you in `blocked`, done in `done`, idle in `idle`. Each status also has its own section heading, icon or badge, so color is never the only sign.
- **Settings > Look** has one option. "Mine"'s Sidebar button, Space marks and Helpers are gone, because the sidebar collapses to its rail, draws letter marks and lists no helpers:
  - **Pane gaps:** Off, 4, 8 or 12. Off keeps the panes in one sheet, 4px apart, with no inset from its edge. With a gap, the sheet turns clear and each pane becomes its own rounded card. Its 4px resting border paints `surface`, the same width as the focus halo, so the cards have no `border` line. The glass shows in the gaps.
- **Keys and clicks** are the mods' own. The sidebar's collapse button narrows the sidebar to its rail, and the rail's expand button widens it again. Hovering the rail shows the full sidebar over the sheet. **Focus sidebar** in the palette gives the keyboard to the list, or to the rail while the sidebar is collapsed. The side panel buttons show and hide the side panel and pick Files, Changes, Browser or Pull requests in it. The grip in the gap before the side panel drags its width.

## Built from

```
root (row, canvas, window blur)
├─ sidebar (column, 268px, min 44, max 480; collapsed: 76px, 44px off macOS)
│  ├─ sidebar-top       block 46px  glass-sidebar {part: top}   chrome, window drag
│  └─ sidebar-list      block       glass-sidebar {part: list}  chrome
├─ work (column, chrome)
│  ├─ top-bar-gap (row, 11px)  window drag
│  ├─ top-bar (row, 42px)
│  │  ├─ tabs           block       sheet-tabs-browser {style: toolbar}  window drag
│  │  └─ side-panels    block 162px side-panels  window drag
│  ├─ work-body (row, padding 3px above and below)
│  │  ├─ sheet-split (row, not resizable)
│  │  │  ├─ sheet (row, surface, radius 12, border, shadow sm)
│  │  │  │  └─ main     tab: active, panes with glass pane headers
│  │  │  └─ panel       row 378px (290 to 910: the grip plus a 280 to 900px card), not resizable
│  │  │     ├─ panel-grip  block 10px  side-panels {grip: true}
│  │  │     └─ panel-card  column (surface, radius 10, shadow sm)
│  │  │        └─ panel-body  stack, active pull-requests:
│  │  │           files {bare}, changes {bare}, browser {bare} (each radius 10, border),
│  │  │           pull-requests  branch-pr (branch-pr draws the border)
│  │  └─ sheet-right-margin 10px
│  ├─ work-foot (row, 7px)
├─ usage                  block 0px  usage {headless: true}
├─ desktop-notifications  block 0px
├─ dock-badge             block 0px
└─ copy-indicator         block 0px
```

The mods, and where each one comes from:

| Mod | Source |
| --- | --- |
| `glass` | `mods/glass` in this folder: the layout's own mod. |
| `side-panels` | `mods/side-panels` in this folder: the side panel buttons, which drive this layout's `panel` row and `panel-body` stack, and, placed again with `grip: true`, the grip that drags the panel's width. |
| `glass-sidebar` | `mods/glass-sidebar` in this folder: the sidebar, its rail and its hover overlay. Its computer button opens the machine menu of Herdr's `sheet-side`. |
| `files`, `changes` | Herdr ships them. |
| `sheet-tabs-browser`, `browser` | [`browser-panel`](../browser-panel) in this repo. The `style: toolbar` and `restore_sidebar: false` props need a `sheet-tabs-browser` that has them, and the `bare` prop needs a `browser` that has it. |
| `usage` | [`usage`](../usage) in this repo. The `headless` prop and the shared `usage.rings` need a `usage` that has them. |
| `copy-indicator` | [`copy-indicator`](../copy-indicator) in this repo. |
| `desktop-notifications` | benjaminsicard's [herdr-mods](https://github.com/benjaminsicard/herdr-mods). |
| `dock-badge` | The earlier Dock badge mod. |
| `branch-pr` | Only in Mike's own `~/.config/herdr-app/mods`. It is not in this repo or in any public folder. |

[`notification-badge`](../notification-badge)'s `agent-alerts` does the work of both `desktop-notifications` and `dock-badge` in one block. To use it, put one `agent-alerts` block in place of those two.

## Watch out

- **Bar height.** The sidebar top stays at 46px, as in mine. The work column's top bar takes the same 56px to the cards as before, split as an 11px drag strip, a 42px bar and 3px of work-body padding, so the capsules sit low, close to the cards. The toolbar style's tallest parts are its 36px capsules, the heading capsule among them, with the space name and subtitle on one line. They fit in 42px with 3px above and below, enough for most of their small shadow. The tab scrollbar draws inside the capsule.
- **Rounded panes give up program backgrounds.** With Pane gaps off, the panes have radius 11, and Herdr paints a program's own background into the terminal padding only in square panes. So a full-screen program with its own background shows a band of the theme's background in the 14 by 12px padding, and the pane header keeps the theme color instead of taking the program's. Mike chose the rounded corners over this.
- **No child background in a rounded card's corner.** Herdr does not clip a child to its parent's radius. A child that paints a background over the whole card, such as the main block, fills the card's corners square outside the curve. So the main block paints nothing. Check every rounded card corner in a zoomed 2x crop, in light and dark, with split panes and with the side panel open.
- **Rounded corners under blur.** Herdr ignores `corners` (the corner cut) when the window blurs. So the sheet, the cards and the gapped panes use `radius`, `border` and `shadow`, and nothing in this layout uses `corners`.
- **Content stays opaque.** Text on content must not depend on the desktop. Keep `surface` and the terminal background opaque in both themes, and paint every card and pane frame with `surface`. Only `background`, `chrome`, `canvas` and the overlay colors (`hover`, `selected`, `raised`, `border`, `input`) have alpha.
- **A clear `background` lets the desktop in.** Herdr fills the whole window with the theme's `colors.background` before it draws anything, so the glass shows the desktop only while that color is clear. Its RGB still matches `surface`, in case something reads it without its alpha. The theme's top-level terminal `background` must stay `#rrggbb`: Herdr refuses the layout if it has an alpha.
- **Mods that paint `background` need a fallback.** `sheet-tabs-browser`, `glass-sidebar` and `usage` use the theme's `surface` wherever they would paint `background`, but only when `background` is translucent, so other layouts look as before. An older copy of one of them paints a clear active tab pill, a clear `!` on the needs-you badge or clear usage cards. Herdr's own `prompt` and `picker` inputs paint `background` too: on Glass they show the dialog's `popover` color behind their border.
- **Do not paint `chrome` over `chrome`.** Each layer of translucent `chrome` adds opacity, so a node that repaints it looks darker than the sidebar. That is why the root is clear, the sidebar's list paints no second `chrome` under its rows, and the pane gaps choices set the sheet and the main block to `canvas`.
- **A shadow needs room inside its parent.** Herdr clips a node to its parent, so a card's shadow stops in a straight line at the parent's edge. The work-body row has only 3px of padding above and below, to keep the cards close to the top bar's capsules, and the 7px work-foot row under it makes up the 10px of glass below the cards. So the outer few pixels of the cards' small shadow stop at the work-body's edge, below the cards, where they are barely visible. More padding moves the cards away from the capsules.
- **The side panel's gap is the grip.** Herdr 0.1.21's divider takes only `width`, `color`, `hover` and `active`, so it cannot draw a short rounded bar like the one macOS draws between split windows. So the 10px of glass before the card is a block that runs `side-panels` with `grip: true`, and that copy draws the bar and handles the drag. The grip sits inside the `panel` row, so it shows and hides with the card. Neither `sheet-split` nor `panel` is resizable, so Herdr's own boundary drag cannot compete with the grip, and the `panel` row's limits are the card's 280 to 900px plus the grip's 10px.
- **One card for all four panels.** Pull requests is the fourth child of the `panel-body` stack, so a switch only picks a child, and the card keeps one width for all four. A switch never resizes the sheet, which matters to programs that keep a brief narrow size on screen after a resize.
- **One frame per card in the side panel.** branch-pr draws its own rounded border, so the card itself paints only `surface`, its radius and its shadow, and Files, Changes and Browser each carry the 1px border and radius 10. They run with `bare: true`, so none of them draws a second border inside it.
- **A frosted focus halo before contrast.** Keyboard focus shows as one 4px frosted halo on panes, the tab row, the side panel buttons and the sidebar's controls and rows. On a pane it is `halo_surface`, a frosted white ring with a light blue tint, at about 1.4:1 on a light pane. Mike accepted that gap on 2026-12-18 (vault note `decisions/2026-12-18-glass-subtle-pane-focus-halo.md`), so the contrast test records the pane halo as an accepted gap (`todo`), not a failure. On the glass it is `halo`, the accent at about 56% in light and the light accent at 50% in dark, because a paler ring did not show on the tinted glass. The glass behind it is not checked, like text on the glass. `ring` and `accent` keep their 3:1 check, because the Base components still draw them.
- **Glass before contrast.** Mike chose a strongly translucent glass over guaranteed contrast on it. At 40% `chrome`, text in the sidebar and the top bar can fall below 4.5:1 over a very dark desktop in light, or a very light desktop in dark. The tests check text only on the opaque cards: plain, hovered and selected rows. The keyboard focus ring, `ring` or `accent`, and `accent_foreground` on an `accent`-filled focused row pass 3:1 there. The terminal's ANSI colors are not checked. To get guaranteed contrast on the glass back, raise the `chrome` alpha until a test of text on glass over a black and a white desktop passes, about 92% in light and 94% in dark.
- **The toolbar style** needs a `sheet-tabs-browser` that knows `style: toolbar`. An older copy ignores the prop and draws its plain look. So does a `sheet-tabs-browser` that reads the style from `init`'s first argument, because Herdr passes null there. This repo's copy reads it with `props()`. An older `sheet-tabs-browser` also does not know the `side-panels` mod, so it draws its own panel buttons beside the side panel buttons, and the two fight over each space's panel. One without `focus-first` and `focus-last` ignores them, so Tab and Shift-Tab out of the side panel buttons stay there. The previews were drawn before the pane sidebar, with the Spaces and Agents lists.
- **`herdr-app shot` captures no glass.** It draws the window without the desktop behind it, and `screencapture -l` draws the blur as a flat grey. To see the glass, capture the screen with the window in front of something coloured.
- **A scratch Herdr home needs a short path.** Herdr's sockets live in `HERDR_APP_HOME` and `XDG_RUNTIME_DIR`, and macOS allows 103 bytes for a socket path. Under a long folder the window starts but serves no commands.
- **The hover overlay has no frame.** Herdr frames every floating block, so Glass uses no floating block: the rail is the sidebar column itself, and the full sidebar on hover is a frameless window overlay. Check in a live window, in light and dark, that the overlay opens on hover and closes when the pointer leaves, and that its fill reads over the sheet.
- **Notifications in a test window.** A test window with real `desktop-notifications` or `dock-badge` sends real banners and badges. Use stand-in mods that draw an empty block.

## Done when

- `node --test` in this folder passes. It checks that the layout keeps every block of "mine" with its mod, that it names no agent-chat mod, that the themes it names ship here, that the sidebar holds only the control pill and the pane list, groups panes into the inbox and one idle card per repo with a line per checkout, finds each pane's repo and checkout through git, names the repo and branch in each row and spoken label, keeps each line's fold in shared state, shows a pane's space, tab and pane on a click, keeps a plain terminal with its checkout's idle panes, orders agent navigation by agent address, draws one usage mark per shared usage account and only the `usage` mod's own logos, with an inner session ring and an outer week ring whose arcs stay on their circles, the logo at its old size and place and the mark within the 44px rail, that collapsed it narrows the column to a rail that carries the controls, the inbox with a different mark per status and its repo mark, a card per repo with a bar per checkout, and the rings and works by keyboard, that hovering the rail opens a frameless overlay of the full sidebar that changes no size and closes when the pointer leaves, that no floating drawer or sheet margin remains, that the side panel buttons open one side panel at a time, remember each space's choice and work by keyboard, that on Windows and Linux the window buttons come last in the top bar and in Tab order, that the tab capsule centers over the sheet and the heading starts at its left edge with the sidebar open or a rail and with or without a side panel open, that the top bar draws no Show sidebar button, that the pane header acts on its own pane and draws its line on the edge that faces the terminal, that it draws and withdraws the controls other mods publish and hands their clicks back, that `install.sh` installs every mod from its own folder, and the WCAG contrast of both themes on the opaque cards: 4.5:1 for text, hovered and selected rows included, and 3:1 for `ring` and `accent`, the focus ring the Base components draw. The pane halo, `halo_surface`, is an accepted gap below 3:1 that the test records as a `todo`, as "A frosted focus halo before contrast" above says. It also checks that the panes meet the sheet's edge with nested corners, that a pane's focus border is as wide as its resting border under every Pane gaps choice, that the halo colors ship in both themes, that the side panel buttons draw the halo outside the button without moving it, and that the buttons sit at least the halo's width apart. It does not check text on the glass.
- `herdr-app check` passes for each mod the layout names.
- With `install.sh` run into a Herdr home, `layout.switch {"name": "glass"}` shows it, and `herdr-app status` reports `"layout": "glass"` and no errors.
- Settings lists "Glass" beside "mine", with its own preview picture, and "mine" still switches back.
- With the system in light and in dark mode, the window takes `glass-light` and `glass-dark`, and the desktop shows through the sidebar and the top bar but not through the cards.
- Pane gaps at 8 shows each pane as its own rounded card on glass.
