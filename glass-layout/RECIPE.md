# Glass

Mike's Herdr window restyled as a Mac app with Liquid Glass. The sidebar and the top bar are frosted glass that shows the desktop through it. The panes, the side panel and the pull requests sit on opaque, rounded cards. Light and dark each have their own theme, and every text color passes 4.5:1 in both. It runs the same mods as the "mine" layout, so it does everything that layout does. The look comes from the layout and its two themes alone.

![Glass](preview.png)

The preview shows the light theme. `preview-dark.png` shows the dark one. Herdr drew both from made-up spaces, agents and pull requests. The glass was added afterwards over a blurred wallpaper, because `herdr-app shot` does not capture what is behind the window.

## What you see

Left to right, top to bottom. Every color is a theme color by name, so light and dark follow the system.

- **The window:** no system title bar. The macOS window buttons sit at 12, 16. The whole window is glass: the root paints `chrome`, and the window blurs the desktop behind it.
- **Sidebar, 268px**, on glass. It folds to a 44px rail or hides, under Settings > Look > Sidebar button.
  - **Top, 46px:** Search or run, and the sidebar button. Dragging it moves the window.
  - **Spaces and Agents**, one above the other, each at least 90px. The agents list uses agent-inbox's source-list style. The 1px line between them is invisible until the pointer is on it, then it turns `accent`. Drag it to share the height.
  - **Usage, 70px:** plan usage for each signed-in account.
  - **Footer, 32px:** the machine picker and the settings button.
- **Top bar, 46px**, on glass, in sheet-tabs-browser's toolbar style: the space name over a status subtitle, the tabs, New tab, and the Files, Changes and Browser buttons. Dragging an empty part moves the window.
- **The sheet**, an opaque card on `background`, radius 12, a 1px `border` line and a small shadow. 10px of glass sits to its right and under it.
  - **Panes:** the active tab's panes, inset 4px from the card's edge and 4px apart, each with radius 8, so their corners nest inside the card's 12. A lone pane is framed the same way. Its inset does not show, because the sheet, the main block, the pane and the pane's resting border all paint the same opaque `background`. The focused pane has a 1px `accent` line that follows those corners. Other panes fade by 15%. Each pane has a 32px header, the agent-chat pane header.
  - **Side panel, 368px** (280 to 900), hidden until a top bar button opens it, behind a 1px `border` line: Files, Changes or Browser.
- **Pull requests, 368px** (280 to 900), its own opaque card beside the sheet with a 10px glass gap. branch-pr draws the card's 1px `border` line at radius 10, so the block adds only `background` and the small shadow at that radius, and the card has one frame.
- **Desktop notifications, Dock badge and copy indicator:** blocks of no size at the end of the root.

### Themes

`themes/glass-light.json` and `themes/glass-dark.json`. The glass is `chrome` with alpha, at about 92% in light and 94% in dark, so its text stays legible over a black or a white desktop. `canvas` is fully clear. Everything that holds content is opaque.

| Color | Light | Dark |
| --- | --- | --- |
| `chrome` (glass) | `#f2f2f4ec` | `#26262aef` |
| `background`, `surface` | `#ffffff` | `#1c1c1e` |
| `popover` | `#ffffff` | `#2c2c2e` |
| `raised` | `#ffffffc4` | `#3a3a3ecc` |
| `hover` / `selected` | `#0000000d` / `#0000001a` | `#ffffff12` / `#ffffff21` |
| `border` / `input` | `#0000001a` / `#00000029` | `#ffffff1f` / `#ffffff2e` |
| `foreground` | `#1d1d1f` | `#f5f5f7` |
| `muted`, `dim`, `idle`, `unknown` | `#545459` | `#bfbfc3` |
| `accent`, `solid`, `ring`, `done` (dark `#8ec4ff`) | `#0052ac` | `#8dc4ff` |
| `accent_foreground`, `solid_foreground` | `#ffffff` | `#0b1220` |
| `working` | `#794b00` | `#f0c060` |
| `blocked` | `#a51f18` | `#ffa9a1` |
| `terminal_foreground` | `#25272c` | `#e3e3e6` |

Terminal background, foreground, selection and cursor: light `#ffffff`, `#1d1d1f`, `#cfe0fa`, `#1d1d1f`; dark `#1c1c1e`, `#f5f5f7`, `#2f4466`, `#f5f5f7`. The 16 ANSI colors are in the theme files.

## How it behaves

The mods do the work, so they behave as their own folders describe. What the layout adds:

- **Agent status** shows in the agents list and the tab bar as each mod draws it: working in `working`, needs you in `blocked`, done in `done`, idle in `idle`. Each status also has its own section heading, icon or badge, so color is never the only sign.
- **Settings > Look** has the same four options as "mine":
  - **Pane gaps:** Off, 4, 8 or 12. Off keeps the panes in one sheet, inset 4px and 4px apart. With a gap, the sheet turns clear, each pane becomes its own rounded card with a 1px `border` line, and the side panel becomes its own card too. The glass shows in the gaps.
  - **Sidebar button:** fold to a rail, or hide.
  - **Space marks:** a colored square with the first letter (the default here), or a color dot.
  - **Helpers:** start shown, or folded.
- **Keys and clicks** are the mods' own. The top bar buttons show and hide the side panel and pick Files, Changes or Browser in it.

## Built from

```
root (row, chrome, window blur)
├─ sidebar (column, 268px, min 44, max 480)
│  ├─ sidebar-top       block 46px  sheet-side {part: top}     window drag
│  ├─ sidebar-lists     column, 1px clear divider, accent on hover
│  │  ├─ spaces         block       sheet-side {part: spaces}
│  │  └─ agents         block       agent-inbox {part: agents, style: source-list}
│  ├─ usage             block 70px  usage
│  └─ sidebar-footer    block 32px  sheet-side {part: foot}
├─ work (column)
│  ├─ tabs              block 46px  sheet-tabs-browser {style: toolbar}  window drag
│  ├─ work-body (row)
│  │  ├─ sheet-left-margin  10px, hidden
│  │  ├─ sheet (row, background, radius 12, border, shadow sm)
│  │  │  ├─ main        tab: active, panes with agent-chat-pane headers
│  │  │  └─ panel       column 368px, hidden
│  │  │     └─ panel-body  stack: files {bare}, changes {bare}, browser
│  │  ├─ pull-requests-gap  10px
│  │  ├─ pull-requests  block 368px  branch-pr (background, radius 10, shadow sm; branch-pr draws the border)
│  │  └─ sheet-right-margin 10px
│  └─ work-bottom       10px
├─ desktop-notifications  block 0px
├─ dock-badge             block 0px
└─ copy-indicator         block 0px
```

The mods, and where each one comes from:

| Mod | Source |
| --- | --- |
| `sheet-side`, `files`, `changes` | Herdr ships them. |
| `agent-inbox` | [`agent-inbox`](../agent-inbox) in this repo. The `style: source-list` prop needs an `agent-inbox` that has it. |
| `sheet-tabs-browser`, `browser` | [`browser-panel`](../browser-panel) in this repo. The `style: toolbar` prop needs a `sheet-tabs-browser` that has it. |
| `usage` | [`usage`](../usage) in this repo. |
| `agent-chat-pane` | [`agent-chat`](../agent-chat) in this repo. |
| `copy-indicator` | [`copy-indicator`](../copy-indicator) in this repo. |
| `desktop-notifications` | benjaminsicard's [herdr-mods](https://github.com/benjaminsicard/herdr-mods). |
| `dock-badge` | The earlier Dock badge mod. |
| `branch-pr` | Only in Mike's own `~/.config/herdr-app/mods`. It is not in this repo or in any public folder. |

[`notification-badge`](../notification-badge)'s `agent-alerts` does the work of both `desktop-notifications` and `dock-badge` in one block. To use it, put one `agent-alerts` block in place of those two.

## Watch out

- **Bar height.** The top bar and the sidebar top stay at 46px, as in mine, not B's 56px. The toolbar style's tallest parts fit in 46px: its two-line title, 15px semibold over 11px, is about 34px, and its 36px tab capsule leaves 5px above and below, which covers the tab scrollbar's 4px below the capsule.
- **Rounded panes give up program backgrounds.** With Pane gaps off, the panes have radius 8, and Herdr paints a program's own background into the terminal padding only in square panes. So a full-screen program with its own background shows a band of the theme's background in the 14 by 12px padding, and the pane header keeps the theme color instead of taking the program's. Mike chose the rounded corners over this.
- **Rounded corners under blur.** Herdr ignores `corners` (the corner cut) when the window blurs. So the sheet, the cards and the gapped panes use `radius`, `border` and `shadow`, and nothing in this layout uses `corners`.
- **Content stays opaque.** Text on content must not depend on the desktop. Keep `background`, `surface` and the pane background opaque in both themes. Only `chrome`, `canvas` and the overlay colors (`hover`, `selected`, `raised`, `border`, `input`) have alpha.
- **Do not paint `chrome` over `chrome`.** Each layer of translucent `chrome` adds opacity, so a node that repaints it looks darker than the sidebar. That is why the pane gaps choices set the sheet and the main block to `canvas`, which is clear.
- **Contrast on rows.** Hovered and selected rows sit on glass in the sidebar and on content cards in Files and Changes. A `selected` row over glass is the hardest ground for text, worst over a black desktop in light and a white desktop in dark. The text colors are set just dark enough (light) or light enough (dark) to pass 4.5:1 there, so do not lighten `muted`, `accent`, `working`, `blocked` or `done` in light, or darken them in dark. The keyboard focus ring, `ring` or `accent`, and `accent_foreground` on an `accent`-filled focused row pass 3:1. The terminal's ANSI colors are not checked.
- **The toolbar and source-list styles** need a `sheet-tabs-browser` that knows `style: toolbar` and an `agent-inbox` that knows `style: source-list`. An older copy ignores the prop and draws its plain look. So does a `sheet-tabs-browser` that reads the style from `init`'s first argument, because Herdr passes null there. This repo's copy reads it with `props()`. The previews were drawn with this repo's copies of both mods and the current theme colors.
- **`herdr-app shot` captures no glass.** It draws the window without the desktop behind it. To see the glass in a picture, shoot twice with `chrome` set to black and to white, and compose the difference over a blurred wallpaper.
- **A scratch Herdr home needs a short path.** Herdr's sockets live in `HERDR_APP_HOME` and `XDG_RUNTIME_DIR`, and macOS allows 103 bytes for a socket path. Under a long folder the window starts but serves no commands.
- **Notifications in a test window.** A test window with real `desktop-notifications` or `dock-badge` sends real banners and badges. Use stand-in mods that draw an empty block.

## Done when

- `node --test` in this folder passes. It checks that the layout keeps every block of "mine" with its mod, that the themes it names ship here, and the WCAG contrast of both themes: 4.5:1 for text on every ground, hovered and selected rows included, and 3:1 for the focus ring.
- `herdr-app check` passes for each mod the layout names.
- With the layout and themes copied into a Herdr home, `layout.switch {"name": "glass"}` shows it, and `herdr-app status` reports `"layout": "glass"` and no errors.
- Settings lists "Glass" beside "mine", with its own preview picture, and "mine" still switches back.
- With the system in light and in dark mode, the window takes `glass-light` and `glass-dark`, and the desktop shows through the sidebar and the top bar but not through the cards.
- Pane gaps at 8 shows each pane as its own rounded card on glass.
