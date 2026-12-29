# Agent alerts

Herdr tells you on macOS when an agent needs you, even when its window is in the background. A red badge on Herdr's Dock icon counts the top-level agents waiting for you or done and not looked at yet, agent chats included. When an agent stops and needs you while Herdr's window is not active, a Notification Center banner says so. When an agent finishes then, a banner says that too. While Herdr's window is active, Herdr shows its own toast and the mod posts no banner. Each banner carries Herdr's icon, names the agent's program, its space and tab and its conversation title, and takes you to that agent when you click it. When a click on Herdr's Dock icon brings Herdr to the front while an agent needs you, Herdr shows the first one that needs you. When none needs you, it shows the first done one. Every other way back keeps the pane on screen. The badge drops, and a banner leaves Notification Center, when its agent's status changes again. The mod draws nothing inside the Herdr window.

![Agent alerts](preview.png)

The preview shows a light-mode `Claude Code needs you` banner, a dark-mode `Codex finished` banner, and Herdr's Dock icon with a badge of 2. It is an illustration with made-up project names, drawn from Herdr's app icon, not a screen capture.

The idea comes from benjaminsicard's [desktop-notifications](https://github.com/benjaminsicard/herdr-mods) mod. This mod is a separate build with its own code.

## What you see

- **The Herdr window looks the same.** The mod's block is 0px high. Its `render` returns one empty `div` with the id `agent-alerts`.
- **A badge on the Dock icon** with the number of agents that need you or are done and not looked at yet, for example `2`. macOS draws the badge in its own style. There is no badge when none is.
- **A Notification Center banner** for each alert, in the style macOS draws:
  - Title: the program's name and what happened, for example `Claude Code needs you` or `Claude Code finished`.
  - Subtitle: the space and the tab, for example `api › Tab 2`.
  - Message: the conversation title. Herdr reports it as the agent's terminal title.
- **The banner icon:** in light mode, a dark tile with Herdr's ivory ram. In dark mode, Herdr's own ivory app icon. This needs the two notifier copies built (see Built from). Without them the icon is the one of whichever program posts the banner.
- The mod plays no sound and attaches no images.

## How it behaves

- **Blocked:** each top-level agent in status `blocked` adds one to the badge. A top-level agent that turns `blocked` from any other status gets a "needs you" banner. It gets one banner per turn, not one per check.
- **Working:** no banner, and it does not count on the badge.
- **Done or idle after working:** a "finished" banner.
- **Done:** each top-level agent in status `done` adds one to the badge. Herdr reports `done` until someone looks at the agent, then `idle`, so it leaves the badge at the next check. A done chat leaves the badge only when something writes its host's `herdr.seen` label. Only the agent-chat block and the `agent-chat-pane` header write it, while the chat's pane has focus in the active window. A chat pane alone does not, so without either of them a done chat stays on the badge. Idle agents do not count on the badge.
- **Herdr active:** while `window().active` is true, no banner of either kind goes out. Herdr shows its own toast then. The mod still records each agent's status, so an alert that came up then is dropped. It does not post when the window stops being active. An agent that is still `blocked` stays on the badge. It gets a banner again only when it turns `blocked` anew while the window is not active.
- **Done or idle after blocked, or done after idle:** no banner.
- **Agent chats:** an `agent-chat` pane draws a chat whose session runs in a host terminal with no pane. `agents()` lists only terminals that sit in a pane, so it never lists the host. The mod pairs each `agent-chat` pane with its host: the shared record `agent-chat.hosted` maps the pane id to `{ session }`, and the live terminal whose label `agent-chat.session` equals that session is the host. The chat then counts and alerts like a terminal agent under the host's address. Its status is the host's `working` or `blocked`. An `idle` host reads `done` while its `turn` is a positive whole number that differs from its `herdr.seen` label, and `idle` after that, so a finished chat's banner goes once someone looks. A pane with no live host, a host with no pane, and a missing or malformed record add nothing. A record of any shape never throws, so it never stops the badge or the banners of the terminal agents. When two panes show one session, the chat counts once, under its first pane.
- **Sub-agents:** never count and never alert, even when blocked. A sub-agent is an agent whose terminal has a `parent`. Its parent counts if the parent is blocked or done.
- **Other machines:** an address such as `vps/t7` is treated like a local one.
- **When the mod starts:** the first check sets the badge and records each agent's status. It posts no banner. After that, an agent that appears for the first time already `blocked` gets a "needs you" banner. One that appears in any other status gets none.
- **Removal:** when an agent's status differs from the one its banner reported, or the agent is gone from the list, its banner is taken out of Notification Center. A chat's banner is also taken out when the chat now shows in another pane than the one its click leads to. A finished agent turns `idle` once you look at it, so its banner goes then.
- **Zero:** the badge is cleared.
- **Close:** when the mod's copy closes, it clears the badge.
- **Click on a banner:** Herdr comes to the front and the notifier runs `herdr-app do agent.focus '{"terminal":"<address>"}'`, which shows that agent. For a chat it runs `herdr-app do pane.focus '{"pane":"<pane>"}'` instead, because `agent.focus` cannot show a host with no pane.
- **Herdr comes to the front:** Herdr gives a mod no reason for an activation, so the mod checks for a Dock click itself. A 200 ms timer, and each render, read `window()?.active`. When it turns true after a read that was false, the mod notes the time and `focused()`, and runs `/usr/bin/osascript` once with a JavaScript script, with a 1-second timeout. The script reports the time, the seconds since the last left mouse press, key press and modifier change, the pointer in global display points with the origin at the top left, the bounds of each on-screen window of the Dock's process at level 20, the Dock's level, the Dock's `orientation`, `tilesize`, `show-recents` and `static-only`, the bundle ids of `persistent-apps`, `recent-apps` and `persistent-others`, the bundle ids of the running apps with a Dock icon, and the bundle id of the app in front, which is Herdr. It needs no macOS permission.
  - It is a Dock click when all of these hold. The press came no more than 1 second before Herdr was seen active and not after. No key press and no modifier change came at or after the press, which rules out Cmd-Tab. Exactly one Dock window shows, and the pointer is inside its bounds, the screen the Dock is on. The pointer is less than one tile size from the Dock's edge, and along the edge inside Herdr's area, measured from the middle of the Dock window. The Dock lays its icons out in order from its middle: Finder, the kept apps, a separator, the recent and running apps that are not kept, a separator, the kept others and the Trash. With `show-recents` off, the running apps that are not kept follow the kept apps with no separator, so the Dock has one separator. Herdr's icon is in its own slot when it is kept, else anywhere in the recent and running section. Each icon is a tile wide, and each separator up to half a tile. Herdr's area runs from the leftmost to the rightmost center those give, widened by half a tile for the icon and another half tile for a miscounted item or spacing. An unset tile size or a broken list, Herdr in no section, `static-only` on, an orientation other than bottom, left or right, or any missing fact, is no Dock click.
  - At the activation, the mod also reads the agents, terminals, panes, spaces and shared records, and picks the target with `dockTarget` and the focus it noted. It does not use the last 2-second check, which can be older than the activation, and it does not read them again after the answer, when the pane on screen may already be marked seen.
  - The mod then shows that target, with its `focusOf` command, only when the answer came within 1 second of the activation, the window is still active, and the focus has the same space, tab, pane and terminal as at the activation. A failed, late or unreadable answer moves nothing.
  - The first one is the waiting top-level agent or chat shown in the first pane of the shared `glass-sidebar.needs-you` record that holds one. The record lists the panes that need you on each Needs you card of the Glass sidebar, card by card, in the order it shows them. Without such a pane, it is the first by Herdr's space, then tab, then pane order. With none waiting, it is the first `done` one by Herdr's space, then tab, then pane order. With none waiting and a done one in the pane in focus at the activation, nothing moves. With none of either, nothing moves.
  - A Dock click while Herdr is already active changes no window state, so the mod runs no check and moves nothing. Neither does the first read after the mod starts.
- **Checks:** a 2-second timer reads the agents, and so does each render. The timer keeps the alerts going when Herdr does not draw the block. The badge is set only when its text changes.
- **Posting:** it tries, in order, the copy whose icon fits the macOS appearance, the other copy, Homebrew's `terminal-notifier`, and last AppleScript's `display notification`. The first one that exits 0 posts the banner. A program that is missing or fails is skipped.
- **Banner text:** any `[`, `(`, `{`, `"`, `<`, `-`, `\` or white space at the start of the title, subtitle or message is dropped, so the notifier can read it. `[WIP] login` shows as `WIP] login`. A message left empty falls back to the next name.
- **Permission:** a copy that exits 3 is not allowed to notify yet. The mod then launches that copy once through `open -n` with the same banner, which makes macOS ask the person for permission. It asks once per copy each time the mod starts. That alert still goes out through the next program in the order.
- No clicks, keys or hovers inside the window.

## Built from

- `mods/agent-alerts/mod.json`: `{ "place": "bottom", "size": 0, "title": "Agent alerts" }`. Herdr reads it when the folder is new, and adds a block with `content: { "mod": "agent-alerts" }` and no height to the current layout.
- `watch.js`: pure functions with no `herdr` import.
  - `topLevelAgents(agents, terminals)`: agents with an address that is not the address of a terminal with a `parent`. Missing lists and empty entries count as nothing.
  - `badgeCount(agents, terminals)`: the number of top-level agents with `status` `blocked` or `done`.
  - `SIDEBAR_ORDER`: `glass-sidebar.needs-you`.
  - `dockTarget(agents, terminals, shown, { panes, spaces }, focus)`: among the top-level agents with `status === "blocked"`, the one whose `pane`, or for a chat one of its `panes`, comes first in `shown`. Without one, the first of them by the index of its tab's space in `spaces`, then of its tab in that space, then of its pane in `panes`. One with no known place comes after the placed ones, in list order. With none blocked, the first top-level agent with `status === "done"` in that same space, tab and pane order. `null` when none is blocked or done, and `null` when none is blocked and a done one is in `focus`: its `pane`, or for a chat one of its `panes`, is `focus.pane`, or its address is `focus.terminal`.
  - `badgeText(count)`: `String(count)` above zero, else `null`.
  - `compare(before, agents, terminals, herdrActive)`: takes the last statuses by address, or `null` for the first check, and returns the new statuses, the new banner keys by address and the alerts. The first check gives no alerts, and neither does any check with `herdrActive` true. Both still return the new statuses. A blocked alert needs `blocked` now and any other status, or none, before. A finished alert needs `working` before and `done` or `idle` now. Each alert carries `focus`, the `focusOf` command for its agent.
  - `readable(text)`: the text without its leading `[`, `(`, `{`, `"`, `<`, `-`, `\` and white space.
  - `bannerText(agent, kind)`: every part goes through `readable`. Title from `program.name`, else `app`, else `Agent`. Subtitle `space_name › tab_name`, leaving out an empty one. Message the first non-empty of `title`, `pane_name` and `address`.
  - `bannerKey(status, focus)`: the status and the `focusOf` command together, as text. A banner is kept under this key.
  - `movedOn(banners, keys)`: addresses whose banner key differs from the key now, so a new status or a chat in another pane moves the banner on.
  - `focusOf(agent)`: the Herdr command that shows an agent. `["pane.focus", { pane }]` for a chat row, else `["agent.focus", { terminal: address }]`.
  - `quote(text)`: single-quotes text for the shell.
- `chats.js`: pure functions with no `herdr` import. Mods install one by one, so it carries its own copy of the pairing rule the Glass sidebar and the agent inbox use.
  - `HOSTED`: `agent-chat.hosted`.
  - `chatStatus(host)`: `working` or `blocked` as given. `idle` reads `done` while `turn` is a positive whole number unlike the `herdr.seen` label, else `idle`. Anything else is `null`.
  - `hostOf(terminals, hosted, pane)`: the terminal with `state === "live"` and the label `agent-chat.session` equal to `hosted[pane].session`, when the record has its own entry for the pane and that session is a string that is a lowercase UUID. Else `null`, also when reading the record throws.
  - `chatAgents({ panes, terminals, hosted, spaces })`: one row per `agent-chat` pane whose host has a status and an address: `address` (the host's), `status`, `chat: true`, `pane`, `panes` (every pane that shows it), `tab`, `space_name` and `tab_name` from `spaces`, `title` (the host's `report.title`, else the pane's name, else `Agent chat`), `pane_name` and `program: { name: "Agent chat" }`. A second pane on the same host adds no row, only an entry in `panes`. Missing lists and empty entries count as nothing.
  - `withChats(agents, chats)`: `agents` in their own order, then each chat whose address `agents` does not hold.
- `banner.js`: pure functions with no `herdr` import.
  - `notifierArgs(alert, click)`: the options for one banner. `-title`, `-subtitle` when not empty, `-message`, `-group herdr-agent-alerts-<address>`, `-activate dev.herdr.app`, and `-execute <click>` when there is a click command.
  - `clickCommand(herdrApp, [command, args])`: `herdr-app`'s path, `do`, the command and its arguments as JSON, each one quoted for the shell. It takes an alert's `focus`.
  - `groupOf(address)`: `herdr-agent-alerts-<address>`.
  - `notifierOrder(dark, own, others)`, `firstToPost(commands, run)` (exit 0 posts, exit 3 is a refusal, anything else or a failure to start goes to the next one) and `deliver(...)`, which tries the order, asks for permission, and calls the AppleScript fallback when nothing posted. If the fallback fails, it still returns the copies it asked, so their banners can be removed.
  - `askOnce(refused, bundles, prompted, launch)`: launches each refused copy that has a bundle and was not asked before, and returns those that launched.
  - `rememberSenders(senders, address, sent)` and `removeEverywhere(senders, address, removeWith)`: keep every notifier that posted for an agent, and run the removal on each of them.
- `dock.js`: pure functions and the check's script, with no `herdr` import.
  - `WATCH` 200, `LEAD` 1000 and `LATE` 1000, in milliseconds.
  - `SCRIPT` and `dockArgs()`: the JavaScript for `osascript -l JavaScript -e`, which prints the facts as JSON.
  - `readFacts(text)`: the parsed object, else `null`.
  - `herdrSlots(facts)`: Herdr's first and last possible slot from Finder's, the number of slots, the separators before it and in all. `null` when it cannot be placed.
  - `herdrArea(facts)`: the range along the Dock, from its middle, where a press counts. `null` without slots or a tile size.
  - `onDock(facts)`: one Dock window shows and the pointer is in Herdr's area, as described under Herdr comes to the front.
  - `dockClick(facts, seenAt)`: the press lies from `LEAD` before `seenAt` up to `seenAt`, the last key press and modifier change are older than it, and `onDock`.
  - `sameFocus(a, b)`: both exist and their `space`, `tab`, `pane` and `terminal` match.
- `main.js`: the `View`.
  - Reads `agents()`, `terminals()`, `panes()`, `spaces()`, `shared("agent-chat.hosted")`, `shared("glass-sidebar.needs-you")`, `window()` and `focused()` from `herdr`, and finds its own folder with `appHome()`.
  - Runs only when `window()?.platform === "macos"` and `checking()` is false, so `herdr-app check` sets no badge and starts no timer.
  - Starts `cx.timer.every(2000)` for the badge and banners and `cx.timer.every(200)` for the activation in `init`. Herdr re-renders a mod when its live data changes, but its guide does not count the window state among that data, so the timer stays. The last statuses and the last window state start at `null`.
  - Reads them once per check, and builds one list with `withChats(agents(), chatAgents(...))` for the badge and the banners. It passes `Boolean(window()?.active)` to `compare`.
  - Reads `focused()` only when the window turns active, and runs a Herdr command only after a Dock click, through `run`.
  - Runs the Dock check inside its own `cx.spawn`, so it never waits behind a banner.
  - Calls `setBadge(text)` when the text differs from the last one it set, and `setBadge(null)` in `close()`.
  - Runs its posts and removals one at a time, in order, inside `cx.spawn`.
  - Removal is `-remove herdr-agent-alerts-<address>` on each notifier that posted for that agent.
- Programs it runs, all through `exec`:
  - `mods/agent-alerts/HerdrNotifierDark.app/Contents/MacOS/terminal-notifier` and `mods/agent-alerts/HerdrNotifier.app/Contents/MacOS/terminal-notifier`, when built.
  - `terminal-notifier` from the PATH.
  - `/usr/bin/defaults read -g AppleInterfaceStyle`, once per banner. `Dark` means dark mode.
  - `/usr/bin/open -n <copy>.app --args ...`, to raise the permission prompt.
  - `/usr/bin/which herdr-app`, the first time it posts after a start, for the click command.
  - `/usr/bin/osascript`, as the last fallback for a banner, and with `-l JavaScript` for the Dock check each time the window turns active.
  - `herdr-app`, run by the notifier when you click a banner.
- `make-notifier.sh [ivory|dark|all]`: builds the copies next to itself from Homebrew's `terminal-notifier.app`, or from `$TERMINAL_NOTIFIER_APP`.
  - `HerdrNotifier.app`: bundle id `local.herdr.notifier`, Herdr's own `Herdr.icns` copied from `/Applications/Herdr.app`. Used in dark mode.
  - `HerdrNotifierDark.app`: bundle id `local.herdr.notifier.dark`, an icon made from `herdr-dark.svg` with `sips` and `iconutil`. Used in light mode.
  - Each copy gets a new bundle id, name and icon, an ad-hoc signature and a `-version` run.
- Art: `herdr-dark.svg`, Herdr's ram in ivory `#f4f1e9` on a `#1c1d21` tile with 192px corners on a 1024px canvas. `NOTICE` carries its Apache-2.0 attribution.
- No props, keys, network or file writes. Only `make-notifier.sh`, run by hand, writes the copies into the mod's folder.

## Watch out

- `setBadge` and Notification Center are macOS only. On other platforms the mod does nothing.
- Do not call `setBadge` on every check. Compare with the last text first.
- The banner icon always comes from the program that posts it. `terminal-notifier` ignores `-appIcon` and `-sender`. That is why the copies exist.
- macOS shows the permission prompt for a copy only when it is launched through LaunchServices (`open -n`). Running its binary directly never prompts and exits 3.
- terminal-notifier 3.1.0 reads every option value as a property list first. A value that starts with `[`, `(`, `{`, `"` or `<` fails with exit 2, and one that starts with `-` is taken for an option. It also drops one leading `\`. Clean the text before it goes out, or the banner falls through to AppleScript. The `-execute` value starts with a single quote, which it reads as plain text.
- Do not use `settings().dark` to pick the copy. A person can pin Herdr's appearance, so it can differ from the system's. Read `AppleInterfaceStyle` instead.
- The copies are built on each Mac and never shipped. They are binaries made from another project, with a local signature. Without them, banners still post through `terminal-notifier` or AppleScript.
- The mod looks for the copies in `mods/agent-alerts/`. If the folder is renamed, change `FOLDER` in `main.js` too, or the copies are not found.
- AppleScript banners cannot be removed and do not focus the agent on click.
- When `herdr-app` is not on the PATH, a click only brings Herdr forward.
- Use `terminals()` to find sub-agents. `agents()` has no `parent` field.
- Never move on every activation. Cmd-Tab, a banner click and a closing popup also make `window().active` true, and a move then takes the person away from the pane they chose. Move only on a confirmed Dock click, and only while the focus is the one Herdr came forward with.
- Herdr's area allows half a tile for a miscounted item or spacing. Minimized windows, which the Dock draws as extra tiles, a full Dock that macOS shrinks below the set tile size, and magnification can shift Herdr's icon past that tolerance. Then a real Dock click does not count, and nothing moves.
- Find the Dock's windows by the process id of `com.apple.dock` and level 20. The Dock's process also owns windows at other levels, and with auto-hide its level-20 window is off screen while it hides.
- `agents()` never lists a chat's host, and a chat's mod pane has no status. Read the host from `terminals()` through `agent-chat.hosted`. Show a chat with `pane.focus` on its pane, never `agent.focus` on its host.
- If `agents()`, `terminals()`, `panes()`, `spaces()`, `shared()` or `window()` throws, that check is skipped. The last badge stays until the next good read.
- Herdr runs the mod only in a layout that holds its block. It adds the block by itself to one layout, the one on screen when the folder first appears. Every other layout needs it pasted in: `{ "type": "block", "content": { "mod": "agent-alerts" }, "size": { "px": 0 } }`.
- Put the block in a layout once. Two blocks mean two copies of the mod, and each banner then arrives twice.
- After Herdr adds the block, the old top node of the layout is no longer at the top. `titlebar`, `traffic_lights`, `terminal_padding` and `background` only work on the top node, so move them to the new one.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/agent-alerts` reports no errors.
- `node --test tests/*.test.mjs` passes: 103 tests.
- Each banner check below runs with another app in front, unless it says Herdr is active.
- In any tab, a fake agent reports three states in a row, `working`, `blocked` and `working`. Switch to another app during the first 4 seconds:

  ```sh
  printf '\033]7501;state=working\033\\'; sleep 4
  printf '\033]7501;state=blocked\033\\'; sleep 10
  printf '\033]7501;state=working\033\\'; sleep 600
  ```

  Within 2 seconds of `blocked`, the Dock icon shows `1` and a `needs you` banner with the space, tab and title appears. Within 2 seconds of `working`, the badge clears and the banner leaves Notification Center.
- Two blocked agents show `2` on the Dock icon.
- A click on the banner opens Herdr at the fake agent.
- With the fake agent blocked and another tab on screen, switch to another app, then click Herdr's Dock icon: within about half a second Herdr shows the fake agent. With a second blocked agent earlier in the Glass sidebar's Needs you section, it shows that one.
- With the fake agent blocked and another tab on screen, Cmd-Tab back to Herdr, click Herdr's window, or close another app's window or popup over it: the tab and pane on screen stay. With Herdr in front, click its Dock icon: the tab and pane stay.
- With no agent or chat blocked, and one done that you have not looked at, switch away and click Herdr's Dock icon: Herdr shows the done one.
- With no agent or chat blocked or done, switch away and click Herdr's Dock icon: the tab and pane on screen stay.
- With two banners up, click the second agent's banner while another app is in front: Herdr shows that agent, not the first.
- A fake agent whose first state is `blocked`, started after the mod, gives a `needs you` banner.
- A conversation title such as `[WIP] login` still posts through a notifier copy, with Herdr's icon, as `WIP] login`.
- Switch to another app and let the agent go from working to idle: a `finished` banner appears.
- With Herdr active, on a tab that shows neither of them, let one fake agent turn `blocked` and another finish: no banner appears, and the Dock icon shows `2`. Switch to another app: still no banner. Let the blocked agent turn `working` and then `blocked` again: a `needs you` banner appears.
- A blocked sub-agent adds nothing to the badge and gives no banner.
- With another app in front, let an agent chat ask a question: the Dock icon counts it with the blocked terminal agents, and an `Agent chat needs you` banner appears. A click on it shows the chat's pane. Answer it: the badge drops and the banner goes. Let it finish a turn while another app is in front: an `Agent chat finished` banner appears, and the Dock icon counts the chat. Look at the chat in Herdr, with the agent-chat block or the `agent-chat-pane` header in the layout: the badge drops. Switch away with the chat still on screen and nothing blocked, then click Herdr's Dock icon: the chat stays on screen.
- With a chat waiting and another tab on screen, Cmd-Tab away and back to Herdr: the tab and pane on screen stay. Switch away and click Herdr's Dock icon: Herdr shows the chat's pane.
- In light mode the banner shows the dark tile. In dark mode it shows the ivory icon.
- With the two copies deleted, a blocked agent still gives a banner.
