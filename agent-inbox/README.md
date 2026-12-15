# agent-inbox

A mod for [Herdr.app](https://herdr.dev): the sidebar's agents list, with
each open agent chat as a row beside the terminal agents.

It is a copy of Herdr 0.1.21's `sheet-side` sidebar mod with chat rows added.
It lives apart from [`agent-chat`](../agent-chat), because the list is a
sidebar for every agent, not only for chats.

## What it does

- Draws the agents list as Herdr's `sheet-side` does. Terminal agent rows are
  the same.
- Adds one row for each open agent chat pane, when
  [`agent-chat`](../agent-chat) is installed:
  - The row has the chat icon and the chat's status: working, **Needs you**
    while Claude waits for you, done after a turn you have not seen, or idle.
  - The row counts in the list's heading.
  - A click on the row focuses the chat pane.
  - The pin on the row pins the chat, as on a terminal agent.
  - The row sits in space, tab and pane order among the terminal agents.
  - A chat counts as an agent of its tab. So a terminal agent in the same tab
    reads its own title, as it does beside a second terminal agent.
- Reads each chat's status from the contract in agent-chat's README, "Chat
  status for other mods". It imports no agent-chat code.

## Install

Your Herdr agent can install it for you. Give it this folder's address,
https://github.com/mike-bronner/herdr-extensions/tree/main/agent-inbox.

1. Clone the repo:

   ```sh
   git clone https://github.com/mike-bronner/herdr-extensions.git
   ```

2. Copy the mod. Keep the folder name `agent-inbox`, because the mod opens its
   menus and draws its icon by that name.

   ```sh
   cp -R herdr-extensions/agent-inbox/mods/agent-inbox ~/.config/herdr-app/mods/agent-inbox
   ```

3. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/agent-inbox
   ```

4. Do the layout step below.

## The layout step

In the layout you use, `~/.config/herdr-app/layouts/<name>.json`, point the
agents block at the copy:

- Change `"content": { "mod": "sheet-side", "props": { "part": "agents" } }`
  to `"mod": "agent-inbox"`, and keep `"part": "agents"`.
- Leave the other `sheet-side` blocks as they are.
- A shipped layout is read-only, so clone it first with `layout.clone`.

The layout loads when no `layout.error` appears and `herdr-app status` lists
no errors.

## Update

Every commit to `main` ships. The mod never updates by itself. Pull the clone,
then replace the folder:

```sh
git -C herdr-extensions pull
rm -rf ~/.config/herdr-app/mods/agent-inbox
cp -R herdr-extensions/agent-inbox/mods/agent-inbox ~/.config/herdr-app/mods/agent-inbox
herdr-app check ~/.config/herdr-app/mods/agent-inbox
```

## Remove

1. Point your layout's agents block back at `"mod": "sheet-side"`.
2. Delete the mod:

   ```sh
   rm -rf ~/.config/herdr-app/mods/agent-inbox
   ```

## Requirements

- Herdr.app. The list is a copy of Herdr 0.1.21's `sheet-side`.
- [`agent-chat`](../agent-chat) for the chat rows. Without it, the list shows
  the terminal agents only.

## Limits

- The list keeps its own local storage. The first time it runs, the Idle
  section, helper folds and agent ages start fresh.
- It does not get Herdr's later changes to `sheet-side`.
- A chat's status is not checked for a session on another machine. Herdr may
  not list that machine's host terminal to mods, and then the chat has no row.

## Tests

The tests stub Herdr's modules, so they need Node.js but not Herdr. One test
checks that this mod's chat status lookup agrees with agent-chat's copy in
`agent-chat/mods/agent-chat-pane/pair.js`, so run them from a full clone.

```sh
npm test
```

## License

- MIT, copyright 2026 Mike Bronner. See [`LICENSE`](../LICENSE).
- The Lucide icon keeps its own license in
  `mods/agent-inbox/LICENSE-Lucide.txt`.
