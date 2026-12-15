# agent-inbox

A mod for [Herdr.app](https://herdr.dev): the sidebar's agents list as an
inbox. Each terminal agent and each open agent chat has one row, and the agents
that need you are always on top.

It is a copy of Herdr 0.1.21's `sheet-side` sidebar mod with chat rows added.
It lives apart from [`agent-chat`](../agent-chat), because the list is a
sidebar for every agent, not only for chats.

## What it does

- Shows one row for each agent: each terminal agent Herdr lists, and each open
  agent chat pane when [`agent-chat`](../agent-chat) is installed. A pane that
  runs no agent has no row.
- Groups the rows into sections, most urgent first. A section with no rows is
  not shown.
  1. **Needs you:** the agent waits for you.
  2. **Done:** the agent finished a turn you have not seen. It moves to Idle
     once you look at it: through Herdr for a terminal agent, and through the
     chat's `herdr.seen` label for a chat.
  3. **Working.**
  4. **Idle:** folded until you open it, as in Herdr.
- Pinned rows stay in a Pinned section above the others, as in Herdr.
- Shows where each agent lives as `space · tab` on its row, so you never need
  the spaces list to find it. When the agent's own title differs from the tab
  name, such as two agents in one tab, the title comes first.
- Keeps the order in each section steady. A row that comes into a section goes
  after the rows already there, so no row moves when another agent's status
  changes. In Needs you, the agent that has waited longest is first. The order
  survives a restart of the app.
- Ignores Herdr's agents sort setting, and has no sort button.
- Draws the rows as Herdr's `sheet-side` does. A chat row has the chat icon,
  counts in the list's heading, and takes a pin as a terminal agent does.
- A click on a row focuses the agent's pane. For a chat, that is the chat pane.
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
  section, helper folds, agent ages and the order in each section start
  fresh. Until a row changes section, the rows keep space, tab and pane
  order.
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
