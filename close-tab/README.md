# close-tab

Closing the last tab of a space closes the space, and Herdr asks first. This
folder replaces that question with one that can also delete the space's git
worktree.

## What it does

- On the last tab of a space in a linked git worktree, the question has three
  choices:
  - **Cancel**: nothing closes.
  - **Close**: the space closes and the worktree stays. This is the default.
  - **Close and delete worktree**: the space closes, then the worktree goes.
- On the last tab of any other space, the question has only Cancel and Close.
- A tab that is not the last one closes at once, as before.
- The git check runs in the background. Close works at once, and a slow or
  failed check only leaves out the delete choice.
- A space on another machine works the same way. Its git commands run there.

## Keys

- Enter: Close. A quick Enter never deletes anything.
- Escape: Cancel.
- Tab, Shift-Tab, Left and Right: move between the choices.
- Space: press the chosen one.

## What a delete does

1. Checks the worktree again.
2. Names any work that would be lost, and stops until you choose Close and
   delete again with that warning on screen:
   - uncommitted or untracked files.
   - commits in a submodule that no remote has.
   - commits on no branch, in a detached worktree.
3. Closes the space and waits up to 10 seconds for its programs to stop.
4. Checks for lost work again, and stops if new work appeared.
5. Runs `git worktree remove`. It adds `--force` only when the worktree holds
   files you saw named, or submodules, which git otherwise refuses. The branch
   and its commits stay.

## What always stays

- The repository's main checkout. The delete choice never shows for it.
- A locked worktree. The dialog shows the lock's reason.
- A worktree that a terminal of another space, or any terminal outside the
  closing space, is in. The dialog names them. The closing space's own
  sub-agents do not count.

When a worktree you chose to delete stays, the dialog says why. If the dialog
closes before the delete ran, a notification says that the worktree stays.

## Routes

- **Cmd-W**: through this folder's `keys.json`.
- **The tab's close button and its right-click Close** in the tab row of
  `sheet-tabs-browser`, from `browser-panel`. That tab row uses this dialog
  when `mods/close-tab/main.js` is installed, and Herdr's own question when it
  is not.
- **The command palette's Close tab** is Herdr's own entry. It keeps Herdr's
  plain question.

## Install

1. Copy `mods/close-tab` and `mods/close-tab-menu` into
   `~/.config/herdr-app/mods/`.
2. Run `herdr-app check` on each one.
3. Merge the binding in this folder's `keys.json` into
   `~/.config/herdr-app/keys.json`. It binds `cmd-w` to `mod.open:close-tab`
   in the `global` section, in place of `tab.close`.
4. For the close button and right-click menu, install `sheet-tabs-browser`
   from `browser-panel` at this version or later.

## Tests

The tests stub Herdr's modules and run real git in throwaway repositories under
the system's temporary folder. They need Node.js and git.

```sh
npm test
```
