# agent-inbox

A mod for [Herdr.app](https://herdr.dev): the sidebar's agents list as an
inbox. Each terminal agent and each open agent chat has one card, and the agents
that need you are always on top.

It is a copy of Herdr 0.1.21's `sheet-side` sidebar mod,
with chats added and each agent drawn as a card.
It lives apart from `agent-chat`, because the list is a
sidebar for every agent, not only for chats.

## What it does

- Shows one card for each agent: each terminal agent Herdr lists, and each open
  agent chat pane when `agent-chat` is installed. A pane that
  runs no agent has no card.
- Groups the cards into sections, most urgent first. A section with no cards is
  not shown.
  1. **Needs you:** the agent waits for you.
  2. **Done:** the agent finished a turn you have not seen. It moves to Idle
     once you look at it: through Herdr for a terminal agent, and through the
     chat's `herdr.seen` label for a chat.
  3. **Working.**
  4. **Idle:** folded until you open it, as in Herdr. The list remembers
     whether it is open, also after a restart.
  5. **Ended:** a chat whose agent ended, for example after you exit Claude
     Code. The card stays until you close the chat's tab.
- Pinned cards stay in a Pinned section above the others, as in Herdr.
- A helper's status lifts its parent's card into that helper's section, such as
  Needs you. The card's own mark still shows the parent's status.
- Starts each card with the agent's own title: a chat's title, such as its
  first prompt, or the title a terminal agent reports. Hover the card for
  `space · tab`, so you never need the spaces list to find it.
- Falls back to `space · tab` when the agent has no title of its own. A
  program name, a folder path, a `user@host` or the terminal's address does
  not count as a title.
- On an Ended card, hover to get its buttons:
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
- Keeps the order in each section steady. A card that comes into a section goes
  after the cards already there, so no card moves when another agent's status
  changes. In Needs you, the agent that has waited longest is first. The order
  survives a restart of the app.
- Ignores Herdr's agents sort setting, and has no sort button.
- A chat card counts in the list's heading, and takes a pin as a terminal
  agent does. On the rail it has the chat icon.
- The **+** button in the list's heading opens
  `agent-chat`'s New chat pane in a new tab. Type the first
  message, pick the project and, if you want, the Claude account, and press
  Enter. The chat opens in that project, not in the space you are in.
  agent-chat's README, "Start a chat in a project", tells how the pane works.
  - The pane opens in a new tab of the active space. With no active space,
    it opens in a new space for this computer's home folder.
  - The button sends agent-chat's `open` request with `{ draft: true }`, as
    agent-chat's README says under "For other mods".
  - On the rail, when the sidebar is folded, the button stays at the top of
    the agents list.
- A click on a card focuses the agent's pane. For a chat, that is the chat pane.
- A chat counts as an agent of its tab. So a terminal agent in the same tab
  reads its own title, as it does beside a second terminal agent.
- Reads each chat's status from the contract in agent-chat's README, "Chat
  status for other mods". It imports no agent-chat code.

## The card

Each card has a border, a gap from the next card, and the terminals' background
color. The focused card has the theme's accent color in its place, and all of
its text, icons and status marks take the theme's accent foreground color.
When the theme's background is translucent, as in the Glass themes, the cards
take the theme's `surface` color instead.

1. The title, the age and the status mark. An agent with helpers also has the
   helper fold. Hover shows the pin, or an Ended card's buttons, in place of
   the age. On a card that is not focused, the title is the only text in the
   theme's foreground color, and an idle or ended card's title is muted.
2. The machine for a remote agent, then the project and the branch on the
   left. On the right, the count of uncommitted files and the count of
   unpushed commits, each only when it is above zero. The counts stay as dim as
   the branch. Hover a figure for its name.
   - The list reads the folder the agent's program runs in, on the agent's
     machine. When Herdr does not tell that folder, it reads the terminal's
     folder.
   - A detached HEAD shows `detached` in place of the branch.
   - Unpushed commits count against the branch's upstream. A branch with no
     upstream counts against git's push destination (`@{push}`), when that
     remote branch exists, as with `push.autoSetupRemote`. A branch with
     neither shows `no upstream` on the right, in place of the count.
   - A folder outside git shows only the folder's name.
   - Apart from the machine, the line stays empty until the first read
     finishes, or when the list knows no folder for the agent.
   - On a narrow sidebar, the project, the branch and `no upstream` shorten
     with an ellipsis, and the line never runs past the card's edge.

The list reads git when it first sees a folder, when an agent stops working,
when a local repository changes, and every 30 seconds, all while the window is
visible, focused or not. A hidden window runs no git in the cards. In the
spaces list, a hidden window reads only a folder the list has never read, once,
so a space made while the window is hidden or in the background shows with its
details and not "Loading…". A repository that changes while the window is
hidden is read within a second of the window showing again, in the cards and in
the spaces list.
Drawing the list runs no git. The folded rail stays as it was, with no cards.

## Source-list style

A layout can draw the list as a Mac source list in place of cards. Set
`"style": "source-list"` in the agents block's props:

```json
"content": { "mod": "agent-inbox", "props": { "part": "agents", "style": "source-list" } }
```

- Each agent is a rounded row with no border and a faint fill, the theme's
  hover color, so rows stay apart without boxes inside boxes. Under the
  pointer a row takes the theme's selected color. The focused agent's row has
  the theme's accent color, as a focused card does.
- The list's heading is smaller, semibold and muted.
- Each status keeps a mark of its own shape, so color is never its only
  signal: `!` for Needs you, a filled dot for Done, a spinner for Working, a
  ring for Idle, and a dash for Ended.
- Everything else is as in the card style: sections, sorting, pins, helpers,
  hover buttons, the figures line and Idle spaces.
- Without the prop, or with any other value, the list draws cards.

## Keyboard

The list takes the keyboard in both styles.

- Move onto the list with Herdr's `pane.go` keys, such as `cmd-alt-left`. The
  cursor starts on the first agent, and a ring in the theme's accent color
  shows it. On the focused agent's row the ring takes the accent foreground
  color.
- **Up** and **Down** move a line at a time: the **+** button, a section
  heading, an agent, a helper, an idle space.
- **Left** and **Right** move along a line's controls: an agent, its helper
  fold, then its pin, or an Ended chat's Resume, Close and Close space. The
  cursor's line shows its hover buttons.
- **Tab** and **Shift-Tab** step through every control in order.
- **Enter** or **Space** does what a click does.
- Leave the list with the `pane.go` keys. Keys with Cmd, Ctrl, Alt or Fn go
  on to Herdr.
- The ring shows only while the list has the keyboard.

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
- `agent-chat` for the chat cards. Without it, the list shows
  the terminal agents only. `agent-chat` is not in this repository yet.
- For the **+** button, an `agent-chat` with the New chat pane (see
  agent-chat's README, "Start a chat in a project"). Install it in the app's
  mods before you copy this agent-inbox there.
  - An older agent-chat refuses the request, so a click opens nothing and a
    notice says the request names neither a space nor a folder.
- For one-click **Resume** on an Ended card, an `agent-chat` that handles the
  `resume` request (see agent-chat's README, "For other mods" under "Open a
  tab or space with a chat").
  - An older agent-chat ignores the request. The button then only focuses the
    chat, and you click **Resume** in the chat's Ended bar.

## Limits

- The list keeps its own local storage. The first time it runs, the Idle
  section, the Idle spaces heading, helper folds, agent ages, the order in
  each section and the chats it has seen start fresh. Until a card changes
  section, the cards keep space, tab and pane order. A chat that ended before
  that first run has no card.
- It does not get Herdr's later changes to `sheet-side`.
- A chat's status is not checked for a session on another machine. Herdr may
  not list that machine's host terminal to mods, and then the chat has no card.
- Only a chat on this computer goes under Ended, and only once the list has
  seen it with a live host. A chat that is still starting has no card yet.
- A terminal agent has no Ended card. Herdr lists only terminals whose program
  reports a status, so the card goes when the agent's program exits.
- An Ended card has no pin, because its host terminal is gone.
- The idle time starts when the list first sees a space quiet, so it starts
  again after a restart of the app.
- A shell's own background jobs do not show to the list. A shell that shows
  no program counts as quiet.

## Tests

The tests stub Herdr's modules, so they need Node.js but not Herdr. One test
checks that this mod's chat status lookup agrees with agent-chat's copy in
`agent-chat/mods/agent-chat-pane/pair.js`. It runs when that file is in the
clone, and is skipped when it is not.

```sh
npm test
```

## License

- MIT, copyright 2026 Mike Bronner. See [`LICENSE`](../LICENSE).
- The Lucide icons keep their own license in
  `mods/agent-inbox/LICENSE-Lucide.txt`.
