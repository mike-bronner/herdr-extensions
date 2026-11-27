# Copy indicator

When something is copied to the clipboard while Herdr is the active app, a small rounded "✓ Copied" pill shows just below and right of the mouse pointer for 0.8 seconds, then goes away by itself. It covers a mouse selection copied on release, Cmd+C, a Shift-drag in a program that takes the mouse, such as Claude Code, and any program that writes the clipboard while Herdr is active. The pill takes no keyboard input, so typing still goes to the terminal. The mod draws nothing else in the window.

![Copy indicator](preview.png)

The preview shows a dark terminal with one `git log` line selected, the mouse pointer at the end of the selection, and the pill below and right of the pointer. It is an illustration with made-up project names, not a screen capture.

## What you see

- **The Herdr window looks the same.** The mod's block is 0px in size. It renders one empty `div` with the id `copy-indicator` that fills the block.
- **The pill**, while it shows:
  - A frameless overlay window, 84px wide and 24px high.
  - Corners rounded 12px, the theme's `popover` color as background, and a 1px border in the theme's `border` color.
  - A row, centered both ways, with a 4px gap: `✓` in the theme's `done` color, then `Copied` in the theme's `foreground` color. Text size 12px.
  - Its top-left corner sits 12px right of and 12px below the last pointer position the window reported.

## How it behaves

- **Agent status:** the mod reads no agent status. Working, blocked, done and idle agents change nothing.
- **A copy:** any change of the clipboard text while Herdr's window is visible and active opens the pill. A copy from a selection, Cmd+C, a Shift-drag in Claude Code and an OSC 52 write from a program all count.
- **Same text:** copying text the clipboard already holds opens no pill, because the clipboard does not change.
- **Clipboard loses its text:** no pill. The next text that arrives is a copy.
- **Timing:** the clipboard is read every 250 ms, so the pill can show up to about 250 ms after the copy. It closes 0.8 s after it opens.
- **A second copy while the pill shows:** the first pill closes and a new one opens at the pointer, with its own 0.8 s.
- **Herdr in the background or the window hidden:** the mod reads nothing and forgets the last text it saw. The first read after Herdr is active again is the new starting point and opens no pill. So a copy made in another app shows nothing when you come back, and so does a copy made less than about 250 ms after Herdr comes back.
- **Pointer:** the mod records each pointer move in the window, and the pill opens 12px below and right of the last one. Until the pointer has moved in the window, Herdr places the pill at the pointer.
- **Keys:** the pill is a frameless overlay window, which does not take the keyboard. Typing still goes to the terminal.
- **Clicks:** a press on the pill drags it, because Herdr drags an overlay window on any press. The press does not reach what is under it. No click or Esc is needed to close it.
- **Redraws:** pointer moves and the poll never redraw the window.
- **`herdr-app check`:** starts no timer, reads nothing and shows nothing.

## Built from

- `mods/copy-indicator/mod.json`: `{ "place": "none", "size": 0, "title": "Copy indicator" }`. The block goes into the `children` of the root node of the layout by hand: `{ "id": "copy-indicator", "type": "block", "content": { "mod": "copy-indicator" }, "size": { "px": 0 } }`.
- `copy.js`: pure values and functions with no `herdr` import.
  - `POLL_MS = 250`, `SHOW_MS = 800`, `OFFSET = 12`.
  - `PILL`: `{ mod: "copy-indicator", kind: "window", frame: "none", at: "pointer", width: 84, height: 24, props: { pill: true } }`.
  - `pillAt(pointer)`: `PILL` with `at: { x: pointer.x + 12, y: pointer.y + 12 }`, or `PILL` as it is when there is no pointer.
  - `step(seen, win, read)`: returns `{ seen, show }`. When `win.visible` or `win.active` is not `true`, it returns `{ seen: null, show: false }` and does not call `read`. Otherwise it reads the text and returns `seen: { text }`. `show` is true when `seen` was not `null`, the text is a string, and it differs from `seen.text`.
- `main.js`: the `View`, from `gpui-kit`, with `div` from `gpui-kit` and `h_flex` from `gpui-base`.
  - Reads `window()`, `checking()`, `props()` and `theme()` from `herdr`, and calls `openOverlay` and `closeOverlay`.
  - The same mod draws the pill. The overlay opens with `props: { pill: true }`, and that copy only renders the pill.
  - `init`: does nothing when `checking()` is true or `props()?.pill` is set. Otherwise it starts `cx.timer.every(250)` and runs the first tick at once, which takes the clipboard as the starting point.
  - Each tick calls `step` with the last `seen`, `window()` and `cx.read_from_clipboard()`.
  - On a copy it cancels and closes a pill that shows, opens `openOverlay(pillAt(pointer))`, and starts `cx.timer.after(800)`. That timer closes the pill only when the pill's id is still the one it opened.
  - `render`: the `div` with `.on_window_mouse_move`, which stores `event.position.x` and `.y`. It does not call `cx.notify`.
  - `close()`: cancels the poll, and cancels and closes a pill that shows.
- No programs, network, files, keys, sounds or art.
- `test/copy.test.js` and `test/main.test.js` run with `node --test`. They stub `herdr`, `gpui-kit` and `gpui-base`, so they need Node.js but not Herdr.

## Watch out

- Herdr gives mods no copy event, so the mod watches the clipboard text. Any program that changes the clipboard while Herdr is active shows the pill, even when the person copied nothing. A clipboard manager is one example.
- Read the clipboard only while `window().visible` and `window().active` are both `true`, and forget the last text otherwise. Without that, a copy made in another app shows a pill when Herdr comes back.
- The first read is the starting point, not a copy. Otherwise every start and every return to Herdr shows a pill.
- Do not redraw the view to follow the pointer or to poll. Store the pointer position without `cx.notify`.
- The overlay must use `frame: "none"`. A frameless overlay window does not take the keyboard, so typing keeps going to the terminal.
- The folder must be named `copy-indicator`, because `PILL.mod` opens the pill by that name. If the folder is renamed, change `PILL.mod` too.
- The pill copy of the mod must start no timer, or each pill starts its own poll.
- Without Shift, Claude Code and other programs that take the mouse get no selection from Herdr, so nothing is copied and no pill shows.
- Panels such as Files, Changes and PR do not copy on select, so a selection there shows no pill.
- Put the block in a layout once. Two blocks mean two copies of the mod, and each copy then shows two pills.
- Built and tested against Herdr.app 0.1.18.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/copy-indicator` reports no errors, and `herdr-app status` lists none after the layout loads.
- `node --test` passes: 25 tests.
- In a plain terminal, select text with the mouse. On release, the pill shows just below and right of the pointer and goes away after about 0.8 seconds.
- Cmd+C on a selection shows the pill.
- In Claude Code, a Shift-drag over text shows the pill beside the pointer.
- While the pill shows, typing reaches the shell.
- Cmd+C again on the same text, with the clipboard already holding it, shows no pill.
- Copy text in another app, then switch to Herdr: no pill shows.
- Two copies less than 0.8 seconds apart show one pill at a time, at the second position.
