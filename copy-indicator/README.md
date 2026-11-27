# herdr-copy-indicator

A mod for [Herdr.app](https://herdr.dev). When something is copied to the
clipboard while Herdr is the active app, a small "✓ Copied" pill shows beside
the mouse pointer for about 0.8 seconds.

![Copy indicator](./preview.png)

The preview shows a terminal selection with the pill beside the pointer. It is
an illustration with made-up project names, not a screen capture.

## What it does

- Shows the pill on any clipboard change while Herdr is the active, visible
  app. That covers:
  - a mouse selection copied on release (`copy_on_select`, on by default).
  - Cmd+C on a selection.
  - Shift-drag in a program that takes the mouse, such as Claude Code. Without
    Shift, Herdr makes no selection there, so nothing is copied.
  - any program that writes the clipboard while Herdr is active.
- Opens the pill 12 px below and right of the last pointer position in the
  window. Until the pointer has moved in the window, Herdr places it.
- Closes the pill by itself after 0.8 seconds. It needs no click or Esc.
- Leaves the keyboard alone. The pill opens as a frameless overlay window,
  which Herdr documents as not taking the keyboard, so typing still goes to
  the terminal.
- Reads the clipboard every 250 ms, and only while the window is visible and
  Herdr is the active app. At other times it reads nothing and forgets what it
  saw.
- Never redraws the window to poll or to follow the pointer.
- Shows nothing during `herdr-app check`.

## Install

1. Copy `mods/copy-indicator` to `~/.config/herdr-app/mods/copy-indicator`.
   Keep the folder name: the mod opens its pill by that name.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/copy-indicator
   ```

3. Add this block to the `children` of the root node in the layout you use,
   `~/.config/herdr-app/layouts/<name>.json`. It takes no space.

   ```json
   { "id": "copy-indicator", "type": "block", "content": { "mod": "copy-indicator" }, "size": { "px": 0 } }
   ```

4. Make sure the layout loads: no `layout.error` appears, and
   `herdr-app status` lists no errors.

To remove it, delete the block and the folder.

## Known false positive

- Herdr gives mods no copy event, so the mod watches the clipboard text.
- Any program that changes the clipboard while Herdr is the active app shows
  the pill, even when you copied nothing. Examples are a clipboard manager, or
  a terminal program that writes the clipboard with OSC 52.
- A copy made in another app while Herdr is in the background does not show
  the pill.

## Limits

- Copying text the clipboard already holds shows no pill, because the
  clipboard does not change.
- The pill can show up to about 250 ms after the copy.
- A copy made less than about 250 ms after Herdr becomes the active app, or
  after its window shows again, may show no pill. The mod takes that first
  read as its starting point.
- Panels such as Files, Changes and PR do not copy on select, so a selection
  there shows no pill.
- A press on the pill while it shows drags it and does not reach what is under
  it, because Herdr drags an overlay window on any press.

## Requirements

- Built and tested against Herdr.app 0.1.18.

## Tests

The tests stub Herdr's modules, so they need Node.js but not Herdr. They
passed on Node.js 24.20.0.

```sh
npm test
```
