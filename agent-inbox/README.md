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
  4. **Idle:** folded until you open it, as in Herdr. The list remembers
     whether it is open, also after a restart.
  5. **Ended:** a chat whose agent ended, for example after you exit Claude
     Code. The row stays until you close the chat's tab.
- Pinned rows stay in a Pinned section above the others, as in Herdr.
- A helper's status lifts its parent's row into that helper's section, such as
  Needs you. The row's own mark still shows the parent's status.
- Starts each row with the agent's own title: a chat's title, such as its
  first prompt, or the title a terminal agent reports. `space · tab` follows
  in dim text, so you never need the spaces list to find it.
- Falls back to the tab's label when the agent has no title of its own. A
  program name, a folder path, a `user@host` or the terminal's address does
  not count as a title.
- On an Ended row, hover to get its buttons:
  - **Resume** continues the chat's session in that chat, and focuses the
    chat. It asks agent-chat to resume the session that agent-chat records
    for the chat's pane. agent-chat shows why when the chat cannot resume.
    When agent-chat records no session for the pane, the button only focuses
    the chat.
  - **Close** closes the chat's tab.
  - **Close space** closes the chat's whole space. It shows only when
    nothing else runs in that space, as "Close a space" below says.
- Lists spaces that stay quiet for the idle time under an **Idle spaces**
  heading, below Ended. The idle time is 30 minutes, unless you set it (see
  Settings).
  - The heading starts folded. The list remembers whether it is open, also
    after a restart.
  - A click on a space selects it. Hover a space to get **Close**, which
    closes that space.
  - While the heading is open, **Close all** closes every space it lists.
  - The idle time starts again when something runs in the space.
- Keeps the order in each section steady. A row that comes into a section goes
  after the rows already there, so no row moves when another agent's status
  changes. In Needs you, the agent that has waited longest is first. The order
  survives a restart of the app.
- Ignores Herdr's agents sort setting, and has no sort button.
- Draws the rows as Herdr's `sheet-side` does. A chat row has the chat icon,
  counts in the list's heading, and takes a pin as a terminal agent does.
- The **+** button in the list's heading opens
  [`agent-chat`](../agent-chat)'s New chat pane in a new tab. Type the first
  message, pick the project and, if you want, the Claude account, and press
  Enter. The chat opens in that project, not in the space you are in.
  agent-chat's README, "Start a chat in a project", tells how the pane works.
  - The pane opens in a new tab of the active space. With no active space,
    it opens in a new space for this computer's home folder.
  - The button sends agent-chat's `open` request with `{ draft: true }`, as
    agent-chat's README says under "For other mods".
  - On the rail, when the sidebar is folded, the button stays at the top of
    the agents list.
- A click on a row focuses the agent's pane. For a chat, that is the chat pane.
- A chat counts as an agent of its tab. So a terminal agent in the same tab
  reads its own title, as it does beside a second terminal agent.
- Reads each chat's status from the contract in agent-chat's README, "Chat
  status for other mods". It imports no agent-chat code.

## Close a space

Nothing closes by itself. A space closes only when you click **Close space**,
**Close** or **Close all**. The list offers a space only when it can see that
nothing runs there:

- Each pane in the space is an ended chat or a shell that runs no program.
- No terminal agent and no live chat is in the space.
- The space is on this computer.

The list never offers these spaces:

- The home space: the space named `~`, a space whose folder is your home
  folder, or a space with a pane in your home folder.
- A space with a pane the list cannot read, such as another mod's pane, a
  terminal with no program shown, or a chat that is still starting.
- A space with a tab that lists no pane.

At the click, the list checks the space again, and closes nothing if
something runs there now.

## Settings

Add the setting to `~/.config/herdr-app/settings.json`:

| Setting | Default | What it does |
| --- | --- | --- |
| `agent-inbox.idleMinutes` | `30` | Minutes a space stays quiet before it shows under Idle spaces. Any number above 0. |

The list reads the file when it starts and every 30 seconds.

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
- For the **+** button, an `agent-chat` with the New chat pane (see
  agent-chat's README, "Start a chat in a project"). Install it in the app's
  mods before you copy this agent-inbox there.
  - An older agent-chat refuses the request, so a click opens nothing and a
    notice says the request names neither a space nor a folder.
- For one-click **Resume** on an Ended row, an `agent-chat` that handles the
  `resume` request (see agent-chat's README, "For other mods" under "Open a
  tab or space with a chat").
  - An older agent-chat ignores the request. The button then only focuses the
    chat, and you click **Resume** in the chat's Ended bar.

## Limits

- The list keeps its own local storage. The first time it runs, the Idle
  section, the Idle spaces heading, helper folds, agent ages, the order in
  each section and the chats it has seen start fresh. Until a row changes
  section, the rows keep space, tab and pane order. A chat that ended before
  that first run has no row.
- It does not get Herdr's later changes to `sheet-side`.
- A chat's status is not checked for a session on another machine. Herdr may
  not list that machine's host terminal to mods, and then the chat has no row.
- Only a chat on this computer goes under Ended, and only once the list has
  seen it with a live host. A chat that is still starting has no row yet.
- A terminal agent has no Ended row. Herdr lists only terminals whose program
  reports a status, so the row goes when the agent's program exits.
- An Ended row has no pin, because its host terminal is gone.
- The idle time starts when the list first sees a space quiet, so it starts
  again after a restart of the app.
- A shell's own background jobs do not show to the list. A shell that shows
  no program counts as quiet.

## Tests

The tests stub Herdr's modules, so they need Node.js but not Herdr. One test
checks that this mod's chat status lookup agrees with agent-chat's copy in
`agent-chat/mods/agent-chat-pane/pair.js`, so run them from a full clone.

```sh
npm test
```

## License

- MIT, copyright 2026 Mike Bronner. See [`LICENSE`](../LICENSE).
- The Lucide icons keep their own license in
  `mods/agent-inbox/LICENSE-Lucide.txt`.
