# glass-layout

A layout for [Herdr.app](https://herdr.dev) that looks like a Mac app with Liquid Glass. The sidebar and the top bar are frosted glass over the desktop. The panes and the side panel sit on opaque, rounded cards, and the sidebar's agents and pull requests on faint translucent ones. It has a light and a dark theme. The glass is 40% `chrome`, so the blurred desktop shows clearly through it. Every text color passes 4.5:1 on the cards in both themes. Text on the glass can fall below 4.5:1 over a very dark or very light desktop: the layout trades that contrast for the glass.

![Glass, light](preview.png)

![Glass, dark](preview-dark.png)

The previews are screen captures of a live test window with made-up spaces, agents and pull requests. Another window sat behind it, so the glass in them is real.

## What is in the folder

- `layouts/glass.json`: the layout. Settings names it "Glass".
- `layouts/glass.svg`: the small picture Settings shows for it.
- `themes/glass-light.json` and `themes/glass-dark.json`: the two themes. The layout picks one by the system's light or dark mode.
- `mods/glass`: the layout's own mod, for everything that belongs to the layout. Today it draws the header of every pane, terminal or chat.
- `mods/glass-sidebar`: the left sidebar, the rail it narrows to while it is collapsed, and the overlay that shows the full sidebar while the pointer is on the rail. See "The sidebar" below.
- `mods/side-panels`: the Files, Changes, Browser and Pull requests buttons at the end of the top bar. See "The side panel buttons" below.
- `install.sh`: the install step.
- `RECIPE.md`: the brief to build the layout from scratch, with every size and color.
- `test/`: checks that the layout keeps the functions listed below, that the side panel buttons work, that the sidebar gives each open space one card in the status section of its most pressing pane and sorts pull requests by attention inside each, moves an idle card whose pull requests only wait for others under Waiting on others, counts an approval, with or without a review decision of approved, only when approvals from people who can push reach the higher of the base branch's and the default branch's required numbers, and keeps it from ready to merge while that number is not known, and your own card in Idle as well when the review decision is approved or GitHub sends none, also when it was saved by a version that counted only the base branch, someone else's that asks no review of you and is not assigned to you included, also when its only failing checks are listed for its repository in the list block's `waiting_ignores_checks`, and only then, counts only the latest run of each check, in the search and the details query alike, takes the first pull request `gh pr list` gives for a branch, links a pull request from the search to the checkout that has its branch, or to a worktree with no pane, which opens a new space there, on any connected machine, names the machine on each card while more than one is connected, keeps a slow machine from holding back the others, opens no larger card by pointer or keyboard, reads unresolved threads and behind base in one extra call from a test double of `gh`, makes that call at once, one time per change, when a branch read finds a pull request the saved details do not match, grays a reviewer's ring only once every thread they started is resolved, folds each section from its heading by pointer and keyboard and keeps the fold, keeps every section's heading in view once at every scroll position, in section order, in a stack below the filter row, among the cards or in a stack above the usage rings, with no card moved when a heading changes place, in a short window, beside a card taller than the list and in a list that starts with no heading too, and folds from each place too, shows a pull request card's agent icon only when one of its panes is an agent, shows an agent-chat pane with a live host as an agent card with its host's status and title and a chat with no live host under Other panes, lists the spaces with no agent and no pull request under Other panes in cards that fold, and opens panes, shows each pull request with its author and its reviewers, your pull requests with no pane and those that ask for your review from a test double of `gh`, loads more of them 20 at a time with a button, opens one whose repo has a clone on this computer in a new worktree from a test double of `git`, or in the worktree already in its folder, through a symlink too, with no write, a fork's on the author's own branch, fetched from the repo that holds it, after a question that Cancel answers by default when the fork is someone else's, with a branch of the same name that is not the pull request's left alone, in a partial clone too, finds clones with the real `sh` scan run against folders made for the test, and one with no clone in the browser, filters them with the chips and by project, each card by every repo and pull request it holds, opens Herdr's worktree dialog from the worktree button for the current project or for a clone picked from the scan, a bare repo's worktree included, by pointer and keyboard, and their avatars from a test double of `curl` and of the files, that it narrows to a rail when collapsed and opens its hover overlay from the rail, that the pane header works and draws the controls other mods publish, that an agent-chat pane's header takes its session title and shows only that and its status mark until the pointer is on it, that `join-space` asks about a new shown space only when another space on its machine holds its checkout, whatever opened it, moves the terminal on the default choice and keeps the space on the other, asks nothing in the cases "One space per checkout" lists, ends with the terminal in a pane or a notice that offers it when a space closes, a step of the move fails or the mod reloads at any step, ends every move, and acts only within a minute of the press, and starts no process and asks for no redraw while no space opens, that the install step installs and checks every mod and leaves `keys.json` as it is, that the cards stay opaque, that every sidebar card is translucent and, laid over the glass, lighter than it, except the one card that holds the focused pane, which is opaque, lighter than the glass, legible and says it is current, and follows focus, that every pull request card and rail tile starts its spoken label with its reason, and that both themes pass WCAG contrast on the cards. Run `node --test` in this folder.

Beside its own mods, Glass uses the mods of Mike's "mine" layout for usage, tabs, files, changes, the browser panel, pull requests and the copy indicator, and the `agent-alerts` mod of [`notification-badge`](../notification-badge) for the Dock badge and the banners. The sidebar's computer button opens the machine menu of Herdr's `sheet-side`.

Glass does not use `agent-chat-pane`, the pane header of "mine". Every pane header comes from the `glass` mod. Herdr gives a mod pane no status, so a chat pane's header shows a status, or a Chat | Terminal switch, only when a chat mod publishes one to it, as "Header controls from other mods" below says. An `agent-chat` pane is the exception: "The pane header" below says how its header finds the chat's host.

## The sidebar

The `glass-sidebar` mod draws the whole left sidebar. It is organized by status, with one card per open space: a space with an agent or a pull request in a section for its status, then the pull requests with no pane, then every other space under Other panes. Spaces still exist in Herdr, but the sidebar has no Spaces list or Agents list of its own. An agent and a plain terminal are both panes.

Drag the sidebar's edge with the panes to set its width, up to 480px. The narrowest open width is the room the control row needs: 240px beside the macOS window buttons, 164px without them, so nothing in the row overlaps. Narrower than that, the sidebar draws its rail. Once the edge holds still, the control capsule moves to it. A drag that ends narrower than that minimum ends as the rail, and a drag of the rail to the minimum or more opens the sidebar. The width survives a collapse, a reload and a restart.

From top to bottom:

- **The controls.** One capsule of four icon buttons at the left end of the top bar, its right edge 12px inside the open sidebar's right edge at every open width, which is never narrower than the window buttons' room, the capsule and that 12px together, and centred on the macOS window buttons, as the top bar's heading, tabs and side panel buttons are: collapse the sidebar, the command palette, Settings, and the computer. The palette button only opens the palette. The computer button opens Herdr's machine menu, the same one the old footer opened, and its label names the shown space's machine. Settings carries a dot when an update is ready. Each button has a spoken label. This row moves the window when dragged.
- **The filter chips.** All, Mine and To review sit above the cards while there is a card, with no count on the chip. A click shows only that kind of card, in every section, in the open sidebar, the rail and the hover overlay. To review holds the pull requests that ask for your review and that someone else wrote, and Mine holds every other card: your own pull requests and every agent card. A space's card counts by every pull request it holds, the ones behind "+1" included, so a space with one of each shows under both chips. A pull request you wrote stays under Mine even when a team's review request finds it. A card where an agent needs you shows under every chip. A chip's spoken label names the number of cards it shows. The choice is kept in shared state under `glass-sidebar.filter`, so it survives a restart. The row of chips, project filter and worktree button stays in place at the top of the list, in the open sidebar and the hover overlay. Every section heading and its count stays in view at every scroll position. The headings of sections scrolled past stack right below the row, in section order with the current section's last, and the headings of sections still below the cards stack at the bottom of the list, above the usage rings. A heading whose place is on screen sits there among the cards. The cards scroll between the two stacks and are cut off at each, so no card shows behind a heading, and no card moves when a heading joins or leaves a stack. In a window too short for every heading and a card, the stacks hold only as many headings as leave room for a whole card, and the others scroll with the cards. A card too tall to show whole in the list does not count, folded or not, so it takes no room from the headings, while every other card still gets room to show whole. A heading may take up to a second to change place while you drag the scroll bar. A heading folds and unfolds its section by click and keyboard wherever it sits, and stays in its place, so a second click there undoes it. A fold in the top stack shows what follows right under the heading, and an unfold there shows the section's first card under it. A fold or unfold in the bottom stack or among the cards moves nothing else on screen. A card the list scrolls into view shows whole, clear of both stacks.
- **The project filter.** A pill at the right end of the chips' row, in one capsule with the worktree button after it. When the row is too narrow for the chips, the pill and the button, the capsule moves to a line of its own at the right, and there the chosen name shortens with an ellipsis when it still does not fit, so the groups never overlap. A click or Enter opens a menu of All projects and each repo the cards hold, a pull request behind "+1" and every checkout of an Other panes card included, or the space of a card outside a repo, and a pick shows only the cards that hold that project, in the sections, On GitHub only, Other panes, the rail and the hover overlay. A card where an agent needs you still shows, as it does under every chip, so an agent waiting on you never hides. The pill shows the chosen project's mark and name, or a folder glyph for all. The choice is kept in shared state under `glass-sidebar.project`, so it survives a restart. The top of both pill groups lines up with the top of the sheet.
- **The worktree button.** A branch glyph after the project filter, in the same capsule, whose right edge is on the cards' right edge. It shows even when no card does, alone in the capsule then. It opens Herdr's own worktree dialog, the shipped `worktree` mod, for the current project: the project the project filter shows, else the repo of the focused pane. A project on GitHub only counts when its repo has a clone on this computer.
  - **The menu:** a click or Enter opens Open worktree, New worktree and Other project…, under the project's name, followed by its machine's name when the project is on another machine. Open worktree lists the repo's checkouts and goes to one, and New worktree asks for a branch and makes the worktree and its space. Herdr's dialog does both, so the sidebar opens or makes nothing itself. The dialog opens on the project's own space and folder, so on its machine. Up and Down move the highlight, Enter or Space picks, and Escape or a press outside shuts the menu. The keyboard stays on the button.
  - **No current project:** the button goes straight to the project picker, and so does Other project.
  - **The project picker:** a dialog of every clone the clone scan found, as "Finding clones" below says, each with its name and folder, so two clones of one name differ. Typing narrows it to the clones whose name or folder holds the text. Up and Down move the highlight, and Enter or a click picks one. The pick offers Open worktree and New worktree, which Tab or the arrows switch between, and Enter or a click starts Herdr's dialog in that clone. Escape or a press outside closes the picker. Names, folders and git's reasons show as plain text, with control and invisible characters removed.
  - **Bare repos:** before Herdr's dialog opens in a clone, the sidebar asks git, read only, whether the clone is a bare repo. A bare repo's dialog starts in its first worktree that git does not mark prunable and whose folder exists, so a locked worktree whose folder is gone is passed over. A bare repo with no worktree, and a folder git cannot read, say why they cannot be used, and nothing opens.
  - **An empty scan:** while the scan has not finished, and when it found no clone, the picker says so in place of a list.
  - Its spoken label names the current project and whether the menu is open, or says that a project is to be chosen.
- **The status sections.** Needs you, Done, Working and Idle, in that order, each under a heading with its count. A section with no card does not show. Each holds:
  - one card per open space that has an agent or a pane on a pull request's checkout, in the section of its most urgent pane: needs you, then working, then done, then idle. The card shows that one status mark, also when the space holds several agents.
  - A space with a pane on a pull request's checkout shows the pull request card: the pull request of the pane that needs you or was last active, else that of another pane in the space. When the space holds more pull requests, the number pill adds how many, such as "+1", and the card's spoken label names each of them. Two spaces on one pull request each get their own card.
  - Every other space with an agent shows an agent card, with the title, repo, branch, icon and time of the agent that needs you, else of the last active one.
  - an agent-chat pane counts as an agent pane while its host runs. Its Claude Code runs in a background host terminal with no pane, so Herdr does not list it among its agents. The sidebar finds the host through the pane's session in the shared `agent-chat.hosted` key and the host's `agent-chat.session` label, and takes from the host the status, the report title as the card's title, the folder that places the chat in its checkout, and the time of the last status change. A host that is idle after a turn you have not seen, by its `herdr.seen` label, shows as Done. A chat waits on you under Needs you, counts toward a pull request card's status, reason and agent icon, and a click or Enter focuses the chat pane. A chat pane with no live host shows no status card and sits under Other panes as a mod view,
  - one card per pull request from the search whose branch is checked out in a worktree of a repo open in Herdr where no pane is open, under Idle, because no agent works there, or under Waiting on others when it only waits for others.
  - Inside a section the pull request cards come first, sorted by attention: first a pull request where an agent needs you, then one that asks for your review, then changes requested, then ready to merge, then in review, then drafts. A draft with changes requested sorts with changes requested. Ready to merge means approved with checks that pass, still run or do not exist, and no conflicts. Approved means the approvals from people who can push to the repository reach the higher of two numbers: the number its base branch requires and the number the repository's default branch requires. This holds also when GitHub's review decision says approved, so a pull request stacked on a feature branch with no rule still needs what the default branch requires. Each branch's number is the highest of its classic branch protection, the update rule GitHub gives for you, and all its pull request rules. When GitHub sends no review decision, an open request for changes also keeps a pull request from approved. When neither branch shows a requirement, one approval is enough. While either requirement is not known, an approval does not make it approved, whatever the review decision says. Checks that are not known, or fail, keep a pull request in review. Inside each group, the pull request with the latest GitHub activity comes first. The agent cards follow in Herdr's space order. A pull request card's spoken label starts with its reason, and no card carries a colored edge.
  - A pull request card has three rows. Row 1: the agent's icon when one of its panes is an agent, which shows an agent session is open there, then the title, the time since the pull request's last activity on GitHub, and the status mark of its most urgent pane. The icon is that of the pane that needs you or was last active when it is an agent, else of the card's first agent pane. The icon's spoken label, and the card's, say that an agent session is open and name the agent. A card with only shells or views, and a card with no pane, shows no icon. Row 2: the repo's name, then a dot for the main checkout or a branch glyph for a worktree, and the branch, then the face of the pull request's author at the right edge, with no ring. The branch and the repo's name shorten first, so the face and the machine name stay in view. Row 3: the number pill, the checks as a solid mark (a circle with a check when they pass, an octagon with an x when they fail, a clock when they run, and none when the pull request has no checks or they are not known yet), then up to three more solid marks: a stack of layers when the pull request is stacked, that is, its base branch is not its repository's default branch; a merge conflict mark when GitHub reports conflicts; and a speech bubble with an exclamation mark when one or more review threads are unresolved. One face per reviewer sits at the right edge. A pull request shows no stacked mark while its base or default branch is not known, and no comment mark while its threads are not known.
  - An agent card has two rows. Row 1: the agent's icon, its title, the time since its status changed, and the space's status mark. Row 2: the repo's mark and name with the checkout's dot or branch glyph and branch, or the space's mark and name for an agent outside a repo.
  - A card is one target. A click, or Enter, on it focuses the pane in its space that needs you, else the last active one, the agent whose status changed last. On a worktree card with no pane, it opens a new space in that worktree, on the worktree's machine.
  - While more than one machine is connected, every card that belongs to a machine names it at the right of its repo row, or of its line in Other panes, and in its spoken label: the remote machine's name, or This computer. With one machine, or the others offline, no card names a machine. A card on GitHub only belongs to no machine.
- **Waiting on others.** Pull requests that leave you nothing to do, so Idle holds only what you can act on. The section sits after Idle and before Handed off, in the list, the hover overlay and the rail, with its count, and shows only while it holds a card.
  - An idle card moves here when every pull request it holds waits on others by the rule for its own author, below. A card with your pull request and someone else's moves only when both qualify.
  - Someone else's pull request waits on others when it asks no review of you, directly or through a team, and does not have you among its assignees. Its conflicts, checks, threads, draft state, approval and reviews, yours included, are its author's work, so they do not keep it in Idle. One that asks no reviewer at all moves here too.
  - Someone else's pull request stays in Idle while a fact that decides this is not known: your login, its author, its assignees or its reviews and review requests read whole, a review request whose reviewer GitHub does not name, such as a team the token cannot see, or, when it asks a team, whether the team asks you, because the `review-requested:@me` search holds more pull requests than were loaded. Its mergeable state and checks do not decide it.
  - Your own pull request waits on others when it asks at least one reviewer or team for a review and leaves nothing for you. A pull request counts as yours when you wrote it or the `author:@me` search finds it.
  - Something is left for you on your own pull request when a pull request is a draft, has conflicts, has failing checks, has an unresolved review thread, is approved and so can be merged, or has a reviewer who requested changes and was not asked again.
  - A request for changes stays open until that reviewer approves, the review is dismissed, or they are asked again, also after a later comment of theirs. Their ring shows changes requested while it is open, except that it turns gray once every review thread that reviewer started is resolved, as under Pull requests below. A reviewer who only ever commented counts as commented.
  - A reviewer asked again counts as waiting, whatever GitHub's review decision says. Checks that still run, and no checks at all, leave nothing for you.
  - A check that stays red until the merge by design can be left out of this choice, per repository. In your copy of the Glass layout, `~/.config/herdr-app/layouts/glass.json`, add `waiting_ignores_checks` to the `props` of the `glass-sidebar` block whose `part` is `list` (the `sidebar-list` block). It maps a repository, as `owner/repo` in any case, to the names of its checks to leave out, each written exactly as GitHub names the check or status, without its workflow:

    ```json
    "content": { "mod": "glass-sidebar", "props": { "part": "list", "waiting_ignores_checks": { "owner/repo": ["run-checks"] } } }
    ```

    A pull request whose only failing checks are listed for its repository then counts as if those checks were not there, so it moves here when nothing else is left for you, and the other checks decide as usual. A listed check that fails for a reason you can fix moves the card too. The card keeps its red checks mark, and an approval still does not read as ready to merge. The same name in another repository counts as before. The list ships empty, and `install.sh` copies the shipped layout over your copy, so add the setting again after an install. A value that is not an object, and an entry that is not a list of check names, are left out. A change applies at the next draw, with no restart. When the names of the failing checks or what the other checks say are not known, a card with your own pull request stays in Idle.
  - When a fact is not known on your own pull request, the card stays in Idle: a mergeable state GitHub has not worked out, checks that could not be read, the checks and reviews of a checked-out pull request before the details query has read them, threads the details query has not read, reviews, review requests or checks of which GitHub holds more than were read, an approval while the base branch's or the default branch's approval requirement is not known and the review decision is approved or GitHub sends none, an approval saved by a version that counted only the base branch's requirement, until GitHub is read again, or your login.
  - A pull request that asks for your review stays where it is. A card whose agent needs you, works or is done stays in that status section. Handed off and On GitHub only keep their cards.
- **Handed off.** Your own pull requests that you assigned to someone else: at least one assignee is not you, whether or not you are an assignee too. A pull request counts as yours when you wrote it or the `author:@me` search finds it. Its card keeps its shape, the three-row card when a checkout has it and the one-line card when it is on GitHub only, and leaves Idle and On GitHub only for this section, which sits after Waiting on others and before On GitHub only, in the list and the rail. When one of its agents needs you, works or is done, the card stays in that status section. The assignees come from the branch read and the search, and a pull request whose assignees cannot be read whole is not handed off. The card's spoken label names the assignees. A space's idle card moves here only when every pull request it holds is handed off.
- **On GitHub only.** One card per open pull request of yours, and per open pull request that asks for your review, that no pane in Herdr and no worktree of an open repo has checked out, under its own heading and sorted by attention. A card has the three rows of a local pull request card. The first holds the title and, when a click opens the browser because the repo has no clone on this computer, an open-in-browser mark at the right end. On one that asks for your review, it also shows how long the pull request has waited for you, in the same form as a local card's time, just before that end. The wait counts from GitHub's latest request for your review, or from the latest request to a team when you were asked only through a team, and from the moment a draft was marked ready when that came later. A card with no such request in its last 20 review events, or one saved by an earlier version, shows no time. The second row holds the repo's name, a branch glyph and the pull request's branch, then at the right edge the face of its author, with no ring. The third holds the number pill, the checks, the stacked, merge conflict and unresolved threads marks, and the reviewer faces at the right edge, as on a local card, with you among them on one that asks for your review. The branch and the repo's name shorten first, so the face stays in view. The card's spoken label says that it asks for your review and how long it has waited, what a click does, and names the repo's owner and name, the branch, the author and the reviewers. A click, or Enter, opens it in a worktree when its repo has a clone on this computer, as "Worktrees for a pull request on GitHub only" below says. One whose repo has no clone opens in the browser.
  - **The spoken label.** A pull request card's spoken label names the author, whom the card shows only as a face. After the reason, number and title, it also names the base branch of a stacked pull request, the conflicts when GitHub reports them and how many review threads are unresolved, which the marks show, and what the card does not show: the assignees, the lines added and removed, how many commits the branch is behind its base branch, and the issue the pull request closes. A fact whose answer is not known yet is left out. No card opens a larger card, by pointer or by keyboard.
- **Other panes.** Every space with no agent and no pull request, such as one with only shells or mod views, under the heading Other panes, in one card per space, in Herdr's space order. A space in a repo has the repo's mark and name on top, then one line per checkout: the main checkout first, with a dot, then each worktree, with a branch glyph, then a line with the space's mark and name for its panes outside the repo. Each line shows its branch, or "detached", counts its panes by kind, such as "2 shells · 1 view". A checkout of another repo than the one on top names its own repo before its branch, on screen and in its spoken label. A space outside a repo has its mark and name on one line, and a space with no panes gets one too. The project filter finds a space's card by each repo it holds. A line starts folded. A click unfolds it to show its panes, each with its title. The fold is kept in shared state, so it survives a restart and the rail and its overlay show the same fold. A click on the line of a space with no panes shows that space. Herdr gives a status only to agents, so no pane here shows a status.
- **Folding a section.** Every section heading, Needs you, Done, Working, Idle, Waiting on others, Handed off, On GitHub only and Other panes, is a button with a chevron. A click, or Enter or Space, folds the section to its heading and count, and a second one unfolds it. Its spoken label names the section, its count, and whether it is expanded or collapsed. The fold is kept in shared state under `glass-sidebar.folded`, so it survives a restart and the hover overlay shows the same fold. The rail shows every tile whatever the fold, because it has no heading to unfold a section from.
- **Where the repo comes from.** For each pane's folder the sidebar asks git, with `exec`, for the checkout's top folder, its own git folder, the repo's common git folder, the branch, its remotes, and what each local branch tracks, on the pane's machine. The remotes name the GitHub repos the checkout belongs to. A checkout whose own git folder is the common one is the main checkout, a submodule or a repo with a separate git folder included, and any other is a worktree. A checkout's branch is the first branch one of its panes reports, else the branch git names, or "detached" when git names none. All panes of a checkout share that branch and its pull request, a mod pane with no branch of its own included. A mod pane counts as where its space's first terminal is. A folder is asked once, and again once when a pane there reports a branch other than the one it reported at the last read, so a branch checked out in an open pane gets its tracking read. When that read fails, the pane keeps what the last good read found. Git is asked about at most six folders at a time on each machine, each call stops after 5 seconds, and a folder that answers frees its slot for the next one, so one slow folder holds no other back, and a slow or offline machine holds no other machine back. Until git answers, and while it cannot, the pane shows as outside a repo, and the sidebar asks again after a minute. When only the remotes read or the tracking read fails, the pane shows in its repo with no remotes or no pull request from a fork, and the sidebar asks again after a minute too. Git's own "not a git repository" is kept.
- **Worktrees with no pane.** For each repo that has a pane, once per repo on each machine, the sidebar runs `git worktree list --porcelain -z`, the tracking read and the remotes read in one of its checkouts on that machine, with the same 5-second limit and at most six at a time on each machine, and again every minute. A worktree that names a branch counts. The bare repo, a detached worktree and one whose folder is gone do not. The list is read NUL-separated, so a folder with spaces or a newline keeps its whole path, and git older than 2.36 refuses `-z`, so it shows no worktree cards. When a list fails, the sidebar keeps the last list that succeeded, or shows no worktree card when none has, and asks again after a minute. A worktree where a pane is open is that pane's checkout. Any other worktree whose branch is the branch of a pull request from the search, in a repo with a remote for it, gives that pull request a card under Idle, or under Waiting on others when it only waits for others. A pull request from a fork matches only a worktree whose branch is the pull request's, as "A pull request from a fork" below says. A pull request that an open space's card holds, the one behind "+1" included, gets no worktree card, and two worktrees on branches of one pull request give it one card.
- **Pull requests.** A pill holds only the PR number: green when ready, gray when draft. The reviewers show as one face each, with their GitHub avatar or their initials, and a wide colored ring around the face, with a thin gap in the card's color between the ring and the photo and nothing outside the ring: in GitHub's status colors, green for approved, red for changes requested, blue for commented, and gold for waiting, a reviewer asked to review who has not yet reviewed. In the light theme, the waiting ring is GitHub's brighter gold, not GitHub's own darker brown, which sits too close to the gray at this size. The ring turns gray, and the face's spoken label adds that their comments are addressed, when a reviewer who requested changes or commented started at least one review thread and every thread they started is resolved. Only the first 50 threads are read for this, so on a pull request with more, every ring keeps its color. A reviewer with an unresolved thread of their own, or with only general comments and no thread, keeps their color, and so does every reviewer while the threads are not known. A reviewer asked again after reviewing counts as waiting. The PR author's own reviews and dismissed reviews show no face. The faces overlap, each one on top of the one before, and a thin line in the card's color parts each face from the one before, so two rings of one color still read as two faces. The author shows as one more face, in the second row, with no ring, centered under the column of the last reviewer's ring. Each pill, face and checks mark has a spoken label, and the card's spoken label names them too, the author as "by" and the login.
- **Checks.** A pull request's checks fail when any check failed, was cancelled or timed out, run while any is unfinished, and pass when all passed.
  - Of several runs of one check only the latest by start time counts, as on GitHub's own list of checks. A run that has not started yet counts as the latest. So a cancelled run that ran again counts by its new run.
  - A check run is one check by its workflow, its name and the event that started it, and a status by its context. Checks that share a name in two workflows stay apart, and so do a workflow's run for a push and its run for a pull request.
  - A check whose only or latest run was cancelled still fails.
  - When GitHub holds more checks than were read, the checks fail when a check read failed, and are otherwise unknown.
- **Where pull requests come from.** For each checkout that has a pane and a branch, the open sidebar runs `gh pr list --state open --head=<branch>` in that checkout and takes the first pull request it lists, the newest. gh picks the host and repository itself. It asks for the number, title, draft state, reviews, review decision, checks, head commit, lines added and removed, mergeable state, last update, base branch, the issues it closes and its GitHub node ID, on its machine, and repeats it every 3 minutes while the window shows. It only reads: it never creates, edits, comments on or requests reviews on a pull request. A PR from a fork does not count. `gh pr list` cannot give the approval requirements, so an approval does not make it approved, whatever the review decision says, until the details query below has read them. Drawing never waits for `gh`, and each branch is asked on its own, so one slow answer holds no other branch's card back. When `gh` is missing, signed out, offline or past its time limit, answers with something that is not a list, or the folder has no GitHub remote, the branch keeps the pull request of its last read that succeeded, no error shows, and the branch is read again after 30 seconds instead of 3 minutes. When no read of the branch has succeeded yet, no pull request shows unless the search below finds it, and the space shows an agent card when it holds an agent, else its card sits under Other panes. A read that succeeds and finds no open pull request removes it from the card, so a pull request that closed or merged goes away. The open sidebar shares what it found under `glass-sidebar.pulls`, so the hover overlay shows the same pull requests without asking `gh` again.
- **Pull requests with no pane.** Every 3 minutes while the window shows, the open sidebar runs one read-only GraphQL query through `gh api graphql` on this machine. It searches for your open pull requests (`author:@me`) and the open ones that ask for your review (`review-requested:@me`, which GitHub also matches through a team you belong to), at most 20 each, the latest updated first, with the same fields as above plus the branch, whether it comes from a fork, the repo that holds the branch, the base branch's and the default branch's approval requirements and, for each approval, whether its author can push to the repository. The review search also asks for each pull request's last 20 review-request and ready-for-review events, for the time it has waited. When GitHub holds more than a search lists, a button below the cards says how many it lists and how many exist, under the chip that shows that search. A click, Enter or Space on it loads up to 20 more of that search, with one more read-only query that asks only that search for the next 20 after the last one GitHub listed. A press before any search has answered waits until one does, and then runs that one query. When the search fails instead, the button says the load failed, and another press waits again. A pull request that moved up since the last search can come back on the next 20 and shows once, so a press can bring fewer than 20 new ones. While it loads, the button says so, a second press does nothing, and neither the regular search nor a load of the other search runs beside it. When a load fails, every card stays, the button says the load failed until a press tries again or the next search succeeds. The button goes away once GitHub has no more to list. The regular search keeps as many as you loaded: after its first query it asks for each next 20 in turn, a pull request that two answers both hold shows once, and when one of those queries fails the whole search counts as failed. An answer that carries a GraphQL error counts as failed too, unless each error touches only a pull request's approval requirement or who can push. Then `gh` exits with an error but still prints the answer, and the sidebar reads it: that pull request's approval requirement is not known, and every other fact counts as read. An answer with any other error, or one that cannot be read, keeps the last good search. What you loaded lasts until Herdr restarts, and then each search starts at 20 again. A pull request that an open space's card holds shows on that card, on its pill or behind "+1", and gets no card on GitHub only. On the pill it takes the To review reason when it asks for your review and you did not write it. A pull request the search finds whose branch is checked out where a pane is open, in a checkout with a remote for its repo, gets that checkout's card even before the branch read answers, so a click on it opens the pane, not the browser. A pull request from a fork matches a checkout only when its branch is the pull request's, as "A pull request from a fork" below says. Drawing never waits for the search. When `gh` cannot answer, the sidebar keeps the last search that succeeded, or the one it saved before a restart, shows no error, and searches again after 30 seconds. The next search that succeeds replaces it, so a pull request that closed or merged goes away. The open sidebar shares what it found under `glass-sidebar.search` for the hover overlay, and the loads that run or failed under `glass-sidebar.more`, so a press in the hover overlay loads too. A face shows the reviewer's or author's initials until their avatar is cached. The open sidebar downloads each reviewer's and author's avatar, 48px, from `https://github.com/<login>.png` with `curl` into `mods/glass-sidebar/.avatars/` in Herdr's folder, because a mod can only draw an image from there. The folder is hidden, so a new avatar does not reload the mod. At most 2 avatars download at once, drawing never waits for one, and each login is downloaded again only after 3 days. A failed download keeps the initials, or the avatar cached before, and is tried again after an hour. Each login keeps one file, so a picture that changes kind replaces the old one. A team has no avatar and keeps its initials. The open sidebar shares which avatars it cached under `glass-sidebar.avatars`, so the hover overlay shows them without downloading.
- **Worktrees for a pull request on GitHub only.**
  - **Finding clones.** Every 10 minutes while the window shows, the open sidebar runs one `sh` scan on this computer: `find` up to three folders below the home folder, as `project-finder` does, skipping hidden folders and `~/Library`, then `git rev-parse` and `git remote -v` in each repo it finds. It has a 2-minute limit and runs again after a minute when it fails. The home folder reaches the script only as an argument. The open sidebar shares what it found under `glass-sidebar.clones` once a scan succeeds, an empty list included, which keeps it across a restart, so the hover overlay and the project picker know it too. A repo open in Herdr counts as a clone even when the scan has not found it.
  - **Which clone.** A clone counts when one of its remotes names the pull request's repo, or, for a pull request from a fork, the fork. Among several, the sidebar picks one open in Herdr, then one whose `origin` is the repo, then the first by folder.
  - **What a click does.** Nothing when the branch is checked out already in any of those clones, main checkout or worktree: the sidebar shows that checkout's space, or opens a new space there. Otherwise it runs `git worktree add` at `<worktrees.directory>/<repo folder>/<branch>`, named as Herdr's own New worktree dialog names it, then opens a new space there with `space.new`.
    - **A worktree in that folder already:** when the folder is a worktree of the same clone, the sidebar opens it as it is, on whatever branch it holds, and fetches, makes and writes nothing. It counts when the clone's `git worktree list` names it and its git common folder is the clone's, with symlinks resolved on both sides, so a `worktrees.directory` that goes through a symlink counts. A notice always says which branch it holds, or that it has no branch checked out, because a branch there is never one the sidebar proved to be the pull request's, even with the same name. For the repo's own branches the folder is looked at before the remote, branch-list and letter-case checks. A checkout elsewhere that holds the pull request's branch comes first. The repo folder is the clone's folder, or a bare repo's own folder, such as `web.git`, or the project folder of a hidden `.bare`.
    - **A new branch:** the sidebar first fetches the branch from the clone's remote for the repo into its remote-tracking branch, and makes the new branch from it with `--no-track`.
    - **A local branch that exists:** the worktree comes first, so git refuses a branch that a rebase or bisect holds before anything is fetched or moved. Then the sidebar fetches the branch and compares the two commits. A local branch that is only behind is fast-forwarded with `git merge --ff-only` inside the new worktree. One with commits of its own keeps them. When GitHub also has newer commits, a notice says so, and nothing is merged.
    - **Hook trade-off:** for a local branch that is behind, the post-checkout hook runs when the worktree is added, on the local commit, before the fetch and the fast-forward. A hook that installs dependencies sees the old lockfile. The order stays, because it is what protects a branch in use.
    - **Tracking:** the new or existing branch then tracks the pull request's branch. The sidebar writes `branch.<name>.remote` and `branch.<name>.merge` itself, so this works in a single-branch, shallow or bare clone whose fetch refspecs do not cover the branch. When the branch tracked another branch before, a notice names that branch. When tracking cannot be set, the space still opens, and a notice says the branch does not track the pull request's branch and gives git's reason.
    - **Notices:** a step after the worktree exists that fails, such as the fetch, leaves the worktree on the local commits, and the space still opens with a notice that gives git's reason. When `git worktree add` fails but the worktree exists, as after a failed post-checkout hook, the space opens with a notice that gives the failure. The worktree counts when git lists it at the folder's path or at the path git resolves it to, so a `worktrees.directory` that goes through a symlink counts too.
  - **What it never does.** It never resets, forces or deletes a branch, worktree or folder, never moves a branch outside its new worktree, and it stops with a message that names the folder when the worktree's folder exists and is not a worktree of the same clone, such as a plain folder, a folder inside another worktree, or another clone's worktree. A branch name that starts with `-`, holds a space or a character git refuses, or would place the folder outside `worktrees.directory` is refused before git sees it. For the repo's own branches, a local branch whose name differs from the pull request's branch only in letter case stops the click with a message, because macOS would treat the two as one. No notice or message shows a user name with a password or token from a remote's address, and no tracking setting the click writes holds one.
  - **While it runs.** Every card for the pull request shows a spinner, in the list, the rail and the hover overlay, its spoken label says it is opening, and another click or Enter starts nothing. That includes the worktree card with no pane that shows when git lists the new worktree before the fetch ends. This holds after the space opens too, until a pane on the pull request's branch makes the card local, or for 30 seconds when none does, so a repeated click opens no second space. A pane in the folder on another branch does not count. The `git worktree add` limit is 10 minutes, because hooks can run there. A click in the hover overlay asks the open sidebar to do the work, through `glass-sidebar.opening` and the `glass-sidebar.open` command. The open sidebar drops a request it finds when it starts.
  - **When it fails.** When no worktree was made, a notification names git's reason, no space opens, and the card can be tried again.
  - **A pull request from a fork.** Its branch lives in the author's repo, the fork. The sidebar opens that real branch, so a push from the worktree goes back to the pull request when you have access.
    - **Which clone:** a clone of the base repo or of the fork counts. When GitHub no longer names the fork, as after the author deleted it, the card opens in the browser.
    - **Where it fetches from:** the clone's remote for the fork, `origin` first, so your own pull requests use the remote you push to. With no remote for the fork, the sidebar fetches from the fork's address, as `gh pr checkout` does. That address is the address of the clone's remote for the base repo, with the owner and name swapped. It leaves out a user name, password or token stored in the base repo's address, and keeps only an ssh user name, so a fetch or push to it signs in another way, such as an ssh key or a credential helper like the one `gh auth setup-git` sets up. The sidebar adds no remote and changes no fetch setting. The fetch is `git fetch --porcelain` with no destination, so no local branch moves.
    - **Which branch counts:** a local branch is the pull request's when `branch.<name>.remote` and `branch.<name>.merge` say it tracks the pull request's branch in the fork, through a remote or an address. A remote's address is the one `git remote -v` gives, after git's `url.<base>.insteadOf` aliases, so a remote stored under an alias counts. A branch with the pull request's branch name that tracks nothing counts too when the clone has a remote for the fork, because a branch you pushed without `-u` looks like that. The sidebar reads this with `git config -z --get-regexp` and `git remote -v`, with each place's git reads and each worktree list. Only such a branch, in a pane or in a worktree with no pane, makes the card local, and a click opens it.
    - **A branch that counts:** it is used as it is, as the repo's own branches are. A checkout on it opens. Otherwise its worktree is added before the fetch, and it is fast-forwarded only when it is behind. One with commits of its own keeps them, with a notice when GitHub also has newer ones. Its tracking is written only when it tracks nothing.
    - **A new branch:** it takes the pull request's branch name and starts at the commit the fetch names. Its tracking is written first, then `git branch --no-track` makes it, then `git worktree add` adds its worktree. So when the worktree cannot be made, the branch it leaves counts already, and the next click adds its worktree.
    - **A branch of the same name that does not count,** such as your own `main`, or one whose name differs only in letter case, such as `main` for the author's `Main`, because macOS stores branches without regard to letter case: it, its settings and its remote-tracking branch stay as they are. The new branch takes the author's name in front, such as `octo/main`, in the folder `<worktrees.directory>/<repo folder>/octo-main`. When a branch of that name, or of that name in other letter case, exists too and does not count either, the click ends in a message, and nothing changes.
    - **A name that starts with a remote's name,** in any letter case, such as `origin/main` or `Origin/main`, would hide that remote's branch, so the new branch takes the author's name in front instead. When that name would hide a remote's branch too, the click ends in a message, and nothing changes.
    - **When making the branch fails,** the tracking settings the click wrote are removed, or put back as they were, and no worktree or space is made. The card can be tried again.
    - **Pushing from a branch with the author's name in front:** its name differs from the pull request's branch, so a plain `git push` does not reach the pull request. With `push.default` set to `current`, a plain `git push` makes a new branch with the local name, such as `octo/main`, on the fork, and reports success while the pull request does not change. With git's default, `simple`, it refuses. Push with `git push <remote or fork address> HEAD:refs/heads/<branch>`, such as `git push git@github.com:octo/web.git HEAD:refs/heads/main`. The full reference names the branch on the author's repo, so git cannot read the name as anything else. The notice that opens the worktree gives this command.
    - **Someone else's fork asks first:** a pull request is someone else's when the fork's owner is not your GitHub login, which the search reads, or when the login is not known. Before it makes a worktree from such a fork, the sidebar asks in a dialog, and fetches, makes and writes nothing until you agree. The dialog names the fork's owner, the pull request, the repo the code comes from, in full on a line of its own, and the branch. It takes the keyboard when it opens.
      - **Why:** the branch is that person's code. Making the worktree runs your git hooks, such as `post-checkout`, on it, and anything a hook copies in is open to that code. A tool or agent you start there, Claude Code with its project hooks included, can run it as you.
      - **Answering:** Cancel is the default. Enter on it, Escape, or closing the dialog makes nothing and shows no error, and the card can be clicked again. Tab moves to Open worktree, which goes on as above.
      - **No question:** for your own fork, the repo's own branches, a pull request whose checkout exists already, a worktree already in the pull request's folder, or a card that opens in the browser.
      - **One question:** the open sidebar asks it, so a click in the rail or the hover overlay gets it too, and it outlives the overlay. A repeated click asks nothing more, and a restart drops the question and frees the card.
      - **Untrusted text:** the owner, repo, branch and title show as plain text, with control and invisible characters removed and a long title cut short.
    - **Git version:** git 2.41 or newer, for `git fetch --porcelain`.
    - Everything else is as for the repo's own branches: a branch in use is refused, notices name what went wrong, and the card shows it is opening and can be tried again after a failure.
  - Once the new space's pane reports its checkout, the pull request leaves On GitHub only and shows as a card with a pane.
- **Threads and behind base.** Neither of those reads can tell how many review threads are unresolved or how many commits a branch is behind its base. So, once every branch read and the search have answered, the open sidebar runs one more read-only GraphQL query through `gh api graphql` on this machine, every 3 minutes while the window shows. It asks about every pull request with a card, by its node ID, in one query for those from a checkout and the first 20 of each search, and in one further query for each 40 loaded beyond that. A load makes it ask at once. A branch read that finds a pull request whose head commit or last update the saved details do not match also makes it ask at once, as soon as the reads in progress have answered, so the card is back in its section within seconds. The pull requests that change in one round of reads share one query. Each change gets one early query only: when the answer still does not match, fails or holds no usable facts, the next query waits 3 minutes from that one. It asks about each one's review threads and for how many commits its base branch has that its branch lacks. It also asks for each one's author, reviews, opinionated reviews, review requests, checks, the base branch's and the default branch's approval requirements and who of its approvers can push, with the total count of each list, and the event and workflow of each check run, the same fields as the search, so a pull request from the branch read gets the same reviewers, review and checks state as the search gives. These facts replace those of the branch read only for a pull request from the branch read, only when they are for the same head commit, and only when they are as new as the branch read or newer by GitHub's last update. A pull request from the search keeps what its own search read. A fact touched by an error in the answer stays unknown and replaces nothing: the checks, the reviews and review requests, the approval requirement, the unresolved threads, who is addressed, or how far behind the branch is. An error with no path makes every fact of the answer unknown, those included. Checks GitHub gives as null with no error mean no checks. A failure the branch read sees stays a failure. Until the facts arrive, after a failed read, and on another GitHub host, because this query asks github.com, the branch read's own checks count. gh gives no event and no total count there, so they read failing when the latest run of a check by workflow and name failed, and unknown otherwise. Unknown checks show no mark, keep a card with your own pull request in Idle and keep the pull request from ready to merge. A pull request from a fork is asked about everything except how far it is behind, because its branch lives in another repository, so its card shows no behind count. One whose node ID is not known is not asked about, and neither is one from this repository whose base branch is not known. For a pull request with at least one reviewer, not a team, who commented or requested changes, it also asks who wrote the first comment of each of the first 50 threads, so that a reviewer whose own threads are all resolved gets a gray ring. A login matches in any letter case, with or without an `app/` prefix or a `[bot]` suffix, and a thread from a deleted account matches no reviewer. When more than 100 review threads exist, the count stays unknown, and when more than 50 exist, who is addressed stays unknown. The card's spoken label names the count of unresolved threads and the count of commits behind base. When `gh` cannot answer, the label leaves them out, and no error shows either. When GitHub answers for some pull requests and reports an error for the others, the pull requests it answered for keep them. The open sidebar shares what it found under `glass-sidebar.details`, so the hover overlay's labels name them without asking again. Drawing never waits for it.
- **Usage.** One mark per account around the provider's logo, with no text beside it. The inner ring fills to the week and the next ring, around it, to the 5-hour session, with 1px between neighbouring rings. An account with only one of the two shows one ring, and an account with neither shows one ring filled to its worst limit. An account that spends usage credits beyond its plan limits gets one more ring outside the others, filled to its credits percent. At 0% it shows only its faint track. Each week and session ring takes the usage colour of its own figure, which shows how full that window is. The credit ring stays purple at every fill level, whatever colour the entry sends, so it reads apart from the others. The logo keeps the provider's brand colour, and a black mark draws in its white or light variant on the dark theme. The spoken label names the week, the session and the credits, each with its percent and reset. The figures come from the `usage` mod, which Glass runs as a headless block: it still asks every machine, and shares one entry per account under `usage.rings`. An entry holds only the product name, logo, percent, reset, colour, the session's, the week's and the credits' own percent, colour and reset, and whether it is stale, so no email or machine name reaches shared state. An entry with no `credits` field, or a null or malformed one, draws no credit ring, so an older `usage` mod draws the same rings as before, only closer together. The sidebar builds each ring's spoken label from those fields, and draws a ring only when its logo is one the `usage` mod ships. A click anywhere on the rings, in the open sidebar, the rail and the hover overlay, opens the `usage` mod's Usage window through its `usage.window` command. The press stops at the rings, so no card, heading, rail tile or overlay takes it as well. With no `usage` mod, or one older than the Usage window, the click changes nothing in the sidebar and shows no error. With no figures, there are no rings and so nothing to click.
- **Drawing time.** With hundreds of pull requests loaded, the list, the rail and the hover overlay draw in full only the cards on or near the screen, so each draw stays inside Herdr's time limit. Scrolling and the arrow keys still reach every card. A draw where nothing changed gathers and sorts no card again and reads no saved pull request again, and a git read that finds nothing new redraws nothing. While the window shows, the sidebar draws again once a minute so the ages move on.
- **The selected card stays in view.** The list, the rail and the hover overlay scroll by themselves to show the whole card that holds the focused pane in three cases: when the view opens or another card becomes the selected one, also when it comes back after no selected card was shown; when the selected card moves to another section; and when cards above or below push the selected card out of view, or the list gets shorter and cuts it off, while it was fully in view. They scroll only as far as the card needs, and not at all when it already shows in full. Your own scrolling never counts, so a list you scrolled away stays where it is through a redraw, a refresh, a clock tick or a new height. A selected card in a folded section scrolls nothing, and the sidebar unfolds nothing and changes no filter for it. While the sidebar holds the keyboard, the list does not follow the selected card, and the first draw after the keyboard leaves catches up.

A click on any pane row shows the pane's space and tab and focuses the pane. The selected pane's row and the mark and number of its rail tile, or the mark and icon of its agent tile, sit on a darker fill. Every card, in the sidebar, the rail and the hover overlay, sits on a faint translucent ground inside a 1px `border` line: the theme's `raised`. Laid over the glass, each ground is lighter than it in both themes. The one card that holds the focused pane, in the list, the rail and the hover overlay, sits instead on the opaque `raised_current`, still lighter than the glass, and its spoken label says it is current. No card is current while the focused pane belongs to none. The rows of one Other panes card meet with no gap: only its first and last row round its corners. No card or row has a colored edge. The sidebar also gives each new space a colour for its mark, and publishes the agents in the order it shows them, so `agent.next` follows the list. Chats are left out of that order, because Herdr drops an address that is not the terminal of a pane, and a chat's host has no pane. The agents of a folded section come after all the others, so `agent.next` reaches them last and an agent that needs you stays reachable. In the rail, which shows no fold, the order follows the sections. The list and the rail also publish, under the shared key `glass-sidebar.needs-you`, the panes that need you on each Needs you card, the card's own pane first, card by card, whether the section is folded or not. They write it only when it changes, never while Herdr only checks the mod, and clear it when the list closes. The agent alerts mod reads it to show the first card's waiting agent after a click on Herdr's Dock icon.

Keyboard: **Focus sidebar** in the command palette gives the list the keyboard, or the rail while the sidebar is collapsed. `pane.go` left from the leftmost pane gives the list the keyboard, and `pane.go` up from it gives the controls the keyboard. In the list, Up and Down move between the filter chips, the project pill, the worktree button, section headings, agent and pull request cards, checkout lines and unfolded pane rows, and pass over the cards of a folded section, Right and Left on the chips move the choice and Enter or Space moves it to the next chip, Enter or Space on the project pill or the worktree button opens its menu, where Up and Down move the highlight, Enter or Space picks and Escape shuts it, Right and Left unfold and fold a section heading or a checkout line, and Enter or Space opens a card or row or folds a section or a line. The usage rings come last, after the headings fixed below the cards, as on screen, and Enter or Space there opens the Usage window. In the controls, Left and Right move between buttons and Enter or Space presses one. Escape gives the keyboard back to the panes. The control or row that has the keyboard shows the frosted `halo` ring.

### Collapsed: the rail

The collapse button narrows the sidebar column to a rail, 76px on macOS and 44px elsewhere. The top bar spans the whole window above the sidebar and the panes, so it does not change: the control capsule stays where it was, and its collapse button becomes the expand button in the same place. Only the content below the top bar moves left into the room the sidebar freed. The rail is the same glass as the open sidebar, with no panel, frame or shadow of its own. From top to bottom it shows:

- one tile per card the filter chips and the project filter show, in the open sidebar's order: the status sections, then the pull requests on GitHub only. A pull request tile has its repo's mark, its number pill, and the status mark of its most urgent pane, which needs you, works or is done, in that order, or, when it has no pane, the same open-in-browser mark as its card, or none when a click makes a worktree. An agent tile has its repo's or space's mark, the agent's icon and the status mark of the space's most urgent pane,
- one small card per space under Other panes, with its mark, one bar per line, and below it the panes of its unfolded lines,
- the usage rings, at the bottom.

The rail hides the labels. Each icon keeps its spoken label, and a click does what the same row does in the open sidebar. The heading capsule keeps its place at the top bar's left edge after the control capsule, and the tab capsule stays centered over the sheet, so it moves left with the sheet. The tabs draw no Show sidebar button, because the control capsule's expand button does that job.

Hover the rail and the full sidebar shows over the sheet, as it looks when open. The panes keep their size. It is a Herdr window overlay with no frame, so it takes no keyboard from the panes. Its fill is the sheet's `surface` at 95%, because the window blur only reaches what is behind the window. It is as wide as the open sidebar last was. It closes when the pointer leaves it or moves past its width, and on a press outside it. A click in it works as in the open sidebar, and its expand button opens the sidebar.

Keyboard: **Focus sidebar** in the command palette gives the control capsule and the rail the keyboard while the sidebar is collapsed, as it does with the sidebar open. In the rail, Up and Down move through the agent and pull request tiles, the cards and the panes of their unfolded lines, then the usage rings, and Up from the first one moves to the control capsule above. Enter or Space opens a tile, or the Usage window on the rings, Right and Left unfold and fold every line of a card, and Escape gives the keyboard back to the panes. In the control capsule, Left and Right move through the four controls, Enter or Space presses one, and Down moves back to the rail. The focused icon shows the `halo` ring.

The expand button widens the column to the width it last had open, 268px at first. Herdr's `layout.toggle` for `sidebar` (`ctrl-shift-b` by default) hides the whole column, rail included, and shows it again. The expand button also shows a hidden column.

## The side panel buttons

The `side-panels` mod draws four icon buttons in a capsule at the end of the top bar: Files, Changes, Browser and Pull requests. It lives in this folder because it drives Glass's own nodes: the `panel` row, which holds the grip and the side panel card, and the card's `panel-body` stack, which holds Files, Changes, Browser and Pull requests.

- The four buttons are one group, and the four panels share one card. A press on a closed button opens its panel, or switches the open card to it, and a second press on the open one closes the card.
- A switch between two panels only picks the stack child. The card keeps its width, so the sheet and its terminals never resize on a switch. Opening and closing the card resizes the sheet once.
- The panels share one width, the `panel` row's size. Dragging the grip beside any of them sets it for all four. Herdr keeps it with the layout's other clicks, so it survives a restart.
- The mod sends a layout command only when something must change: a press, a drag of the grip, or a switch to a space whose saved choice is not what shows. A render, a reload or a switch to a space whose choice already shows sends none.
- Each space remembers its choice, the card included. Herdr keeps `localStorage` per mod, and these choices moved from `sheet-tabs-browser` to `side-panels`. So after this update each space's saved panel resets once: the first time you open a space, no panel shows until you pick one again.
- The open button has a filled background, and its spoken label ends in ", shown". Each button has a spoken label and a tooltip.
- Browser and Pull requests show only when `panel-body` holds a `browser` or `pull-requests` block, and Files and Changes only when the workspace picked them.
- On Windows and Linux, where Glass draws the window buttons itself, Minimize, Maximize and Close come after the four buttons, last in the top bar. The mod widens its block once to make room for them. On macOS the system draws the window buttons at the left, and the block stays 162px.
- Keyboard: **Focus side panel buttons** in the command palette gives the buttons the keyboard. Left and Right move inside a group, Enter and Space press a button, and Escape gives the keyboard to the pane below. Tab and Shift-Tab cycle through every group in the top bar: the tabs, the four buttons, then the window buttons where they show. Tab past the last group here goes to the tab row's first group, and Shift-Tab from the four buttons goes to the tab row's last group. From the tab row, Tab past its last group comes to the four buttons, and Shift-Tab from its first group comes to the last group here: the window buttons where they show, or else the four buttons.
- The card appears and hides at once. Herdr layout nodes take no animation.
- The grip: Glass places `side-panels` a second time, with the prop `grip: true`, in the 10px block between the sheet and the card. That copy draws a short rounded bar only while the pointer is over the gap or dragging, and shows the left-right resize cursor. A press and drag there sets the card between 280 and 900px, and the drag follows the pointer outside the gap until the release. The copy covers nothing but its own gap. It binds no keys and takes no palette command. Herdr's `focusable` flag covers the whole mod, so `pane.go` can still land on the grip. When that happens, the grip hands the keyboard on with `pane.go` left, which goes back to the pane focus came from. The palette and Tab out of the tab row send `focus` to every shown copy, so the buttons and the grip both get it. The grip then sends nothing, because the buttons took that same `focus`, and Tab, Shift-Tab or Escape on the buttons right after it stays where it goes. Herdr does not tell a copy which way focus arrived, and no panel in the card takes the keyboard from `pane.go`, so `pane.go` right from the rightmost pane ends back on that pane. Herdr's own boundary drag is off on both sides of the gap.

When a layout places `side-panels`, `sheet-tabs-browser` draws no panel buttons and no window buttons of its own, and leaves both to this mod. In a layout without it, `sheet-tabs-browser` keeps its own Files, Changes and Browser buttons and its window buttons.

The Files and Changes icons come from Herdr's `files` and `changes` mods, the Browser icon from `sheet-tabs-browser`, and the Pull requests icon from `branch-pr`.

## The pane header

Each pane, terminal or chat, gets its header from the `glass` mod. It shows the program icon, the name, and the folder and branch. A terminal pane also shows its status: a spinner while the agent works, "Needs you" when it waits for you, and a dot when it is done. A chat pane shows a status only when a chat mod publishes one, as the paragraph above says. A 1px line in the theme's `border` color runs along the edge that faces the terminal.

- Point at the header to show its split right, split down, zoom and close buttons, and every button other mods publish to it. Each acts on that header's pane. A zoomed pane shows a chip that unzooms it.
- An `agent-chat` pane is named by its chat's session title. The header finds the chat's host terminal as the sidebar does: through the pane's session in the shared `agent-chat.hosted` key and the host's `agent-chat.session` label. With no live host or no title, it takes the pane's own name, then the title an ended host of that session reported, then the pane's title, and only then "Agent chat". It never shows "agent-chat".
- At rest an `agent-chat` pane's header shows only that title and, while the chat works, waits for you or is done, the host's status mark. Point at it to show the program icon, the folder, the zoom chip, every control other mods publish, and the buttons. While a publisher draws its own status mark there, the header draws no second one. At rest a terminal pane or another mod's pane shows its program icon, name, folder and branch, zoom chip and status, and each published mark, but no published button.
- Click the header to focus its pane.
- From the keyboard, Herdr's own pane keys act on the focused pane: the keys bound to `pane.split:right`, `pane.split:down`, `pane.zoom` and `pane.close` in Settings > Keyboard. Mike's config binds them to `cmd-d`, `cmd-shift-d`, `cmd-shift-enter` and `cmd-shift-w`.
- Other mods can add their own controls to a pane's header. The next section describes how.

## Header controls from other mods

Herdr lets only the layout's header mod draw a pane's header. So a mod that wants a control in that header, such as a Chat | Terminal switch or a status mark, publishes it to Herdr's shared store, and the `glass` header draws it. The header holds no logic of its own for these controls. It draws what is published and hands each click back to the publisher.

### Publish

1. Add your mod's folder name to the list at `shared("glass.header.publishers")`, an array of mod names. Add it only when it is missing, and keep the other names.
2. Write one entry per pane to `glass.header.controls.<mod>.<pane>`, where `<mod>` is your mod's folder name and `<pane>` is the pane id from `panes()` or `props().pane`:

   ```js
   { expires: 1765990000000, controls: [ /* controls, drawn left to right */ ] }
   ```

   - `expires`: a time in milliseconds since the epoch, as `Date.now()` gives. The header draws the entry only while `Date.now()` is less than it.
   - `controls`: an array of controls, described below.
3. Renew the entry only while its pane is shown on this screen and the window is visible. Use `expires: Date.now() + 30_000`, and renew every 10 seconds from a `cx.timer`. In each tick, skip every pane that is not shown, and skip every pane while `window()?.visible` is not `true`. Never renew an entry that nobody can see.
4. Publish fresh as soon as a pane shows again, or the window is visible again:
   - A pane mod that publishes for its own pane checks in `render`, and publishes from a task it starts there. Herdr's docs say that mods re-render when `spaces()` changes, and that `render` is where to restart when `window()?.visible` turns true. In each tick that skips the pane, also note the pane as not shown, so that `render` publishes when it next finds the pane shown.
   - A copy with no pane of its own, such as one in a 0px block, checks on a short tick instead. Whether a 0px copy starts, and so whether that tick runs, is not measured. [A publisher with no pane of its own](#a-publisher-with-no-pane-of-its-own) describes it.
   - Unmeasured: nobody has measured whether Herdr calls `render` on a hidden copy or a 0px copy when `spaces()` changes, when a shared value changes, or when the window turns visible. Neither shape depends on it. If `render` does not come, the pane mod publishes on its next 10-second tick, and the 0px copy never waits for `render`.
5. To withdraw your controls from a pane, write `null` to its key. Do it in your view's `close(cx)` too.

Each publisher writes only its own keys, so several mods can publish for one pane without overwriting each other. The header shows each publisher's controls as one group, in the order of the publisher list. If two mods add themselves to the publisher list at the same moment and one name is lost, step 1 on the next renewal adds it again. Mod names may use only letters, digits, `_` and `-`.

### When a pane is shown

A pane is shown on this screen when its tab is the active tab of the active space. If that tab is zoomed, only the zoomed pane is shown:

```js
const shown = pane => {
  const p = panes().find(item => item.pane === pane);
  const tab = spaces().find(space => space.active)?.tabs.find(item => item.id === p?.tab);
  return Boolean(tab?.active && (!tab.zoomed || p.zoomed));
};
```

The header draws only shown panes, so a hidden pane needs no controls. Herdr keeps a hidden copy alive and runs its timers: a pane mod in another tab or behind a zoom still ticks. Every `setShared` redraws the whole window, every mod in it. So each renewal costs one redraw of the window, and a renewal for a hidden pane is a redraw that nobody sees.

`shown()` answers for this screen only, because Herdr keeps the active space, the active tab and zoom per screen (`herdr.d.ts`, `TabInfo`). A copy on another Herdr client renews for its own screen.

### When the window is not visible

`window()?.visible` is false while the platform does not present the window. On macOS that is when it is minimized, hidden, fully covered, on another Space or on a sleeping display (`herdr.d.ts`, `window()`). Herdr keeps running mod timers then, so a renewal would be a redraw that nobody sees. Pause renewal for every pane while `window()?.visible` is not `true`, as Herdr's own docs advise for any poll. `window()` is null when there is no window, such as during `herdr-app check`, so read it with `?.`. When it turns true again, publish fresh for each shown pane: in `render` for a pane mod, on the next tick for a copy with no pane of its own.

### The gap on return

A pane that stays hidden longer than the lease loses its entry, and so does every pane while the window stays not visible longer than the lease. When the pane shows again, the header first draws it without your controls. It draws them on the redraw that your fresh publish causes: one frame later when you publish from `render`, and within one tick when you publish from a timer.

### The lease, and when `close()` does not run

Herdr calls `close()` when a copy's pane, tab or slot goes, and on quit. It does not call it for a hidden copy, for a copy in an inactive tab, or after a crash or a forced quit. So `close()` alone does not withdraw your controls. The lease covers those cases: nobody renews the entry, and a shown header stops drawing it within 2 seconds after `expires`. A header that is not shown does not redraw for it, and draws without it when it shows again.

The entry itself stays in Herdr's saved store. So when you publish, write `null` to the entries of the panes you published for that `panes()` no longer lists. A copy knows only its own pane, so keep the pane ids you publish for under a shared key of your own, as the examples do.

### A control

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string, required | Unique among your controls for this pane. Clicks name it. If two controls share an `id`, the header draws the first one it can draw and drops any later one. A control the header drops for another reason does not hold its `id`. |
| `label` | string | Text drawn in the control. |
| `icon` | string | An SVG path under `~/.config/herdr-app`, such as `mods/<mod>/icon.svg`. Drawn 14px and tinted, like the header's own buttons. |
| `tooltip` | string | Shown while the pointer is on the control. Required when there is no `label`. |
| `action` | string | Makes the control a button. A click hands this value back to you. A button shows only while the pointer is on the header. Without it, the control is a mark that takes no click and shows at rest too, except in an `agent-chat` pane, whose header hides every published control at rest. |
| `on` | boolean | Makes the button a toggle. `true` draws it pressed in: on a filled plate with a 1px outline, in medium weight. Hover and press change only the fill and the text color, so the outline and the weight still show the on state under the pointer. A screen reader hears the name followed by "on" or "off". |
| `tone` | `"working"`, `"blocked"` or `"done"` | Draws the control in that theme color, for status marks. Give it a label or an icon as well, so color is never the only sign. |
| `spin` | boolean | Spins the icon, for a working mark. |

The header drops a control with no `id`, a control with neither `label` nor `icon`, an icon-only control with no `tooltip`, and a control whose `id` an earlier drawn control already has. It drops an entry whose `expires` is not a finite number, such as a string or `NaN`, or whose `controls` is not an array. It skips a publisher name that is not a string, and draws a name that is in the list twice only once. A screen reader announces the `label`, or else the `tooltip`. Buttons look like the header's split, zoom and close buttons, with the same hover and pressed states. A pressed button takes a stronger fill than the plate of an on toggle, so a press never looks like the on state.

### Clicks

A click on a button writes one record to `glass.header.click.<mod>.<pane>`, where `<pane>` is the pane whose header was clicked:

```js
{ id: "1765990000000-3", pane: "p4", control: "terminal", action: "show-terminal", at: 1765990000000 }
```

- The header keeps one record for each publisher and pane: the latest click on that pane. A click on one pane never replaces a click on another pane. A second click on the same pane before you handle the first replaces it, so act on the record you read, not on a count of clicks.
- `id` is new for every click. Act on a record only when its `id` differs from the last one you handled for that pane.
- `pane` is the pane whose header was clicked. `control` and `action` come from your control. `at` is the click time, from `Date.now()`.
- Setting a shared value redraws every mod. So read the record in `render`, and act on it in a task you start there.
- Act in one copy only: the copy whose own pane is the record's pane, or one copy you choose.
- When your copy starts, take each record's current `id` as handled. The store is saved, so the last click from before a restart is still there.

The click route does not use `<mod>.<command>`. That command reaches shown copies only, and `nextCommand()` gives no arguments, so it cannot name the pane. Nobody has measured whether a copy in a 0px block counts as shown. The click route needs no command, so a click reaches a running copy that is hidden. It was designed around that question, not measured:

- A pane mod that publishes for its own pane is a shown copy whenever its header is clicked, because the header sits on that pane. It reads the record in `render`. [Example publisher](#example-publisher) is this case.
- A copy that publishes for other panes and may itself be hidden, such as one in a 0px block, reads each pane's record on its `cx.timer` tick, because Herdr keeps a started copy's timers running while it is hidden. Whether a 0px copy starts at all, and so whether that tick runs, is not measured. Whether a hidden copy redraws on a shared change is not measured. [A publisher with no pane of its own](#a-publisher-with-no-pane-of-its-own) describes this case.

### Example publisher

A pane mod that shows a Chat | Terminal switch, and a working mark while it works, in its own pane's header. It is the shown-copy case: it reads its clicks in `render`. It renews only while its pane is shown and the window is visible, publishes as soon as the pane shows again or the window is visible again, and clears the entries of panes that are gone:

```js
import { View, div } from "gpui-kit";
import { panes, props, shared, setShared, spaces, window } from "herdr";

const MOD = "my-chat";
const PUBLISHERS = "glass.header.publishers";
const MINE = `${MOD}.header-panes`;
const controlsKey = pane => `glass.header.controls.${MOD}.${pane}`;
const clickKey = pane => `glass.header.click.${MOD}.${pane}`;

const shown = pane => {
  const p = panes().find(item => item.pane === pane);
  const tab = spaces().find(space => space.active)?.tabs.find(item => item.id === p?.tab);
  return Boolean(tab?.active && (!tab.zoomed || p.zoomed));
};

export default class MyChat extends View {
  init(_props, cx) {
    this.mode = "chat";
    this.working = false;
    this.shown = false;
    this.handled = shared(clickKey(props()?.pane))?.id;
    cx.timer.every(10_000, () => {
      if (window()?.visible && shown(props()?.pane)) this.publish();
      else this.shown = false;
    });
  }

  publish() {
    const pane = props()?.pane;
    if (!pane) return;
    const names = shared(PUBLISHERS);
    const list = Array.isArray(names) ? names : [];
    if (!list.includes(MOD)) setShared(PUBLISHERS, [...list, MOD]);
    this.sweep(pane);
    setShared(controlsKey(pane), {
      expires: Date.now() + 30_000,
      controls: [
        { id: "chat", label: "Chat", action: "show-chat", on: this.mode === "chat" },
        { id: "terminal", label: "Terminal", action: "show-terminal", on: this.mode === "terminal" },
        ...(this.working ? [{ id: "working", icon: "mods/workspace-chrome/spinner.svg", spin: true, tone: "working", tooltip: "Working" }] : []),
      ],
    });
  }

  sweep(pane) {
    const live = new Set(panes().map(p => p.pane));
    const mine = shared(MINE);
    const before = Array.isArray(mine) ? mine : [];
    for (const gone of before.filter(id => !live.has(id))) {
      setShared(controlsKey(gone), null);
      setShared(clickKey(gone), null);
    }
    const after = [...new Set([...before.filter(id => live.has(id)), pane])];
    if (after.join() !== before.join()) setShared(MINE, after);
  }

  render(cx) {
    const pane = props()?.pane;
    const visible = Boolean(window()?.visible) && shown(pane);
    const click = shared(clickKey(pane));
    const fresh = Boolean(click && click.id !== this.handled);
    if (fresh) this.handled = click.id;
    if (fresh || (visible && !this.shown)) {
      cx.spawn(async (cx) => {
        if (fresh) this.mode = click.action === "show-terminal" ? "terminal" : "chat";
        this.publish();
        cx.notify();
      });
    }
    this.shown = visible;
    return div().size_full().child(this.mode === "chat" ? "the chat" : "the terminal");
  }

  async close() {
    const pane = props()?.pane;
    if (pane) setShared(controlsKey(pane), null);
  }
}
```

Publish again whenever a control's state changes, as `render` does after a click, so the header shows the new state at once.

### A publisher with no pane of its own

A mod can publish for other panes from one copy that has no pane of its own: a block of 0px, with props such as `{"housekeeping": true}` and no `pane`. That copy may itself be hidden, and it cannot rely on `render`. Nobody has measured whether Herdr renders a hidden or 0px copy when `spaces()` changes, when a shared value changes, or when the window turns visible. So the copy does all of its work on one short `cx.timer` tick, such as every 250 ms.

In Glass, append that block to the `children` of the `helpers` column, inside the 10px margin right of the cards, not to the root. While such blocks sat at the root's end, the cards ended well short of the window's right edge.

Unmeasured: Herdr's `AGENTS.md` says that a copy starts the first time it shows, and that a started copy's timers keep running while it is hidden. Nobody has measured whether a 0px block counts as shown. So nobody knows whether a 0px block's copy starts, or whether its timer runs. This shape depends on that timer. Check that the tick runs in your Herdr before you rely on this shape.

In each tick:

1. List the panes it publishes for from `panes()`, such as each pane whose `mod` is your mod.
2. Sweep the gone panes. Keep the panes you publish for in a list under a shared key of your own, such as `<mod>.header-panes`. For each pane in that list that `panes()` no longer lists, write `null` to its controls key and to its click key. Then write the list again without those panes.
3. Read each pane's click key. When the copy first meets a pane, take the record's current `id` as handled, because the store keeps the last click from before a restart. When a record's `id` differs from the last one handled for that pane, act on it.
4. A pane counts as shown when `window()?.visible` is true and `shown(pane)` is true. Publish a shown pane when it was not shown at the last tick, or when you acted on a click for it, and add the pane to your list. A pane that is not shown gets its new state when it shows again.
5. Every 10 seconds, renew only the panes that are shown while the window is visible. Leave the entries of all other panes to run out.

These reads redraw nothing: `panes()`, `spaces()`, `window()` and `shared()`. Herdr names a shared write and `cx.notify()` as what redraws. So a tick that finds nothing new costs no redraw, and the copy writes only when a pane shows, a click arrives, a renewal is due or a pane is gone. A 0px copy draws nothing, so it never calls `cx.notify()`.

Publish from one shape per mod: either a pane mod for its own pane, or one copy with no pane for all of them. Both shapes write the same keys. In `close()`, write `null` to the controls of every pane in your list.

### Example publisher with no pane of its own

A 0px block of the `my-chat` mod that publishes the Chat | Terminal switch for every `my-chat` pane. It acts on a click by keeping the pane's mode and publishing the new state. How the pane itself learns of the change is your mod's own business:

```js
import { View, div } from "gpui-kit";
import { panes, shared, setShared, spaces, window } from "herdr";

const MOD = "my-chat";
const PUBLISHERS = "glass.header.publishers";
const MINE = `${MOD}.header-panes`;
const controlsKey = pane => `glass.header.controls.${MOD}.${pane}`;
const clickKey = pane => `glass.header.click.${MOD}.${pane}`;
const list = value => (Array.isArray(value) ? value : []);

const shown = pane => {
  const p = panes().find(item => item.pane === pane);
  const tab = spaces().find(space => space.active)?.tabs.find(item => item.id === p?.tab);
  return Boolean(tab?.active && (!tab.zoomed || p.zoomed));
};

export default class MyChatHousekeeping extends View {
  init(_props, cx) {
    this.handled = new Map();
    this.modes = new Map();
    this.seen = new Set();
    this.renewed = Date.now();
    cx.timer.every(250, () => this.tick());
  }

  tick() {
    const live = panes().filter(p => p.mod === MOD).map(p => p.pane);
    this.sweep(live);
    const visible = Boolean(window()?.visible);
    const renew = Date.now() - this.renewed >= 10_000;
    if (renew) this.renewed = Date.now();
    for (const pane of live) {
      const click = shared(clickKey(pane));
      const fresh = this.handled.has(pane) && Boolean(click) && click.id !== this.handled.get(pane);
      this.handled.set(pane, click?.id);
      if (fresh) this.modes.set(pane, click.action === "show-terminal" ? "terminal" : "chat");
      const now = visible && shown(pane);
      if (now && (fresh || renew || !this.seen.has(pane))) this.publish(pane);
      if (now) this.seen.add(pane);
      else this.seen.delete(pane);
    }
  }

  sweep(live) {
    for (const pane of this.handled.keys()) {
      if (!live.includes(pane)) [this.handled, this.modes, this.seen].forEach(known => known.delete(pane));
    }
    const before = list(shared(MINE));
    const gone = before.filter(pane => !live.includes(pane));
    for (const pane of gone) {
      setShared(controlsKey(pane), null);
      setShared(clickKey(pane), null);
    }
    if (gone.length) setShared(MINE, before.filter(pane => live.includes(pane)));
  }

  publish(pane) {
    const names = list(shared(PUBLISHERS));
    if (!names.includes(MOD)) setShared(PUBLISHERS, [...names, MOD]);
    const mine = list(shared(MINE));
    if (!mine.includes(pane)) setShared(MINE, [...mine, pane]);
    const mode = this.modes.get(pane) ?? "chat";
    setShared(controlsKey(pane), {
      expires: Date.now() + 30_000,
      controls: [
        { id: "chat", label: "Chat", action: "show-chat", on: mode === "chat" },
        { id: "terminal", label: "Terminal", action: "show-terminal", on: mode === "terminal" },
      ],
    });
  }

  render() {
    return div();
  }

  async close() {
    for (const pane of list(shared(MINE))) setShared(controlsKey(pane), null);
  }
}
```

## One space per checkout

The `join-space` mod keeps one space per git checkout. When a new space opens on a checkout that another space on the same machine already holds, it asks whether to move the new terminal into that space as a tab. It does not matter how the space opened: by a key, a menu, the palette, the sidebar or a script.

- **What it watches.** Glass runs it as a block of no size in the `helpers` column. On each draw and once a second it compares the list of space ids and of loaded machines with the one it saw last, and reads three shared values. While no space opens, that is all it does: it starts no process and asks for no redraw.
- **When it asks.** A new space counts only when its machine's layout was already loaded, so the spaces Herdr brings back at a start, a restart or a reload of the mod are never asked about. It asks only when, within 5 seconds of opening, the new space is the shown space, has the keyboard and the Herdr window is the active one, so a space opened in the background never takes the keyboard. The new space must hold one tab with one terminal, and no other terminal of its own, such as a sub-agent. Then the mod runs `git rev-parse --show-toplevel` in that terminal's folder, on its machine. It runs git again only for the terminals of other spaces on that machine whose folder is inside that checkout, and asks when one of them is in the same checkout. What counts is the folder of a space's terminals, not the space's own folder field. Another worktree of the same repository is another checkout, so it is not asked about. When the user looks away during the git read, the space is asked about if they come back to it within those 5 seconds.
- **Limits.** One dialog shows at a time. A second new space that opens while a dialog is open, while a Move waits for its machine, or in the first minute of a move, is asked about only if both end within its 5 seconds. The open dialog renews its question under `join-space.asking` every 3 seconds. A question not renewed for 10 seconds, such as one left open by a quit, stops blocking the next, and a dialog that is still open takes its question back at its next renewal, such as after a sleep.
- **The dialog.** It names the existing space, and the branch, or the checkout's folder when no branch is checked out. Move is chosen at first. Tab, Shift-Tab and the arrows choose between the two buttons, and Enter or Space presses the chosen one, so Enter alone moves. Esc, a click beside the dialog or Keep both spaces leaves the new space as it is, and the mod does not ask about that space again. Each button has a spoken label, and the dialog's spoken label says what it asks. If either space closes while the dialog is open, the dialog closes and nothing moves.
- **The move.** The dialog writes the answer, with the move it asks for, to shared state under `join-space.answer` and closes. The watching block writes the move under `join-space.moving`, shows the existing space, and runs `terminal.park`, which takes the terminal's pane away while its program keeps running, so the empty new space closes by itself. On each check the block reads that record and takes the next step, so a reload of the mod, a restart of Herdr or a switch to another layout and back continues the move.
- **A choice is fresh for one minute** from the press, not from when the block reads it. Only while it is fresh does the block act. When the terminal has no pane, the block runs `terminal.keep` with `place: "tab"` into a space on the terminal's own machine: the existing space, else the shown space when it is on that machine, else the first space there, shown first when it is not. When that machine has no space left, the block opens one new space in the checkout's folder and keeps the terminal there. It makes at most three tries in all, 10 seconds apart. When the pane appears outside the new space, the block selects that tab, puts the keyboard in its pane and ends the move. After the minute the block opens no space, keeps no terminal and moves no keyboard, because a new tab can take the keyboard by itself.
- **Every move ends**, and the last step looks at the terminal as it is then. When the program has ended, or the terminal has a pane, the move ends with no notice. When the terminal has no pane, one warning says so and a click on it runs `terminal.peek`. When the terminal's machine has a space, the warning offers to keep it in a tab from there. When the machine has no space, the warning says to open one first, because the peek then shows no Keep button. A move ends this way:
  - when the pane appears outside the new space;
  - when the program ends;
  - 10 seconds after the last try, when the three tries are used up or the minute is over;
  - when the terminal has no pane after the minute and 10 seconds have passed since the last try, at once when there was no try, such as a park that Herdr applied late;
  - five minutes after the press, when the terminal still has its pane in the new space;
  - when a newer move starts.
- **Machines that are away.** While the terminal's machine is loading, offline or removed, the block waits for it, for at least five minutes from the press and at least two minutes from when the block first saw the move after a start, and then judges the terminal as above. When the machine is still away after both, the move ends with a warning that the terminal may have no pane, with no click, because a click cannot reach that machine. A move holds back questions about other new spaces only during its first minute, whether or not it waits for its machine.
- **Answers that come late.** A Move read while the new space's machine is still loading waits for it within its minute. When a Move is read more than a minute after it was pressed, nothing moves, and an info notice says so, unless the new space has closed by then. When the new space gained a terminal, its terminal changed or the existing space closed before the move starts, nothing moves, and an info notice says so.
- **The gap.** While Glass is not the shown layout, no block runs. A move whose terminal lost its pane then gets its warning only when Glass shows again, however long that takes, because the record waits in shared state.

## Install

Your Herdr agent can install it for you. Give it this folder's address,
https://github.com/mike-bronner/herdr-extensions/tree/main/glass-layout.

1. Clone the repo:

   ```sh
   git clone https://github.com/mike-bronner/herdr-extensions.git
   ```

2. Run the install step:

   ```sh
   sh herdr-extensions/glass-layout/install.sh
   ```

   It copies the layout, its themes and its `glass` mod into `~/.config/herdr-app`, or into `HERDR_APP_HOME` when that is set. It also copies each mod of this repo that Glass uses, from that mod's own folder: `side-panels`, `glass-sidebar` and `join-space` from this folder, `sheet-tabs-browser` and `browser` from `browser-panel`, `usage`, `copy-indicator`, `agent-alerts` from `notification-badge`, and `close-tab` and `close-tab-menu` from `close-tab`. Then it runs `herdr-app check` on each mod it copied. It replaces files of the same names, so your own `glass.json`, or a mod you changed with one of those names, is overwritten. It stops before it copies anything if one of those mod folders is a symlink, and leaves every other mod as it is. At the end it names the mods it cannot install.

   It keeps the notifier copies you built inside your installed `agent-alerts` folder. To build them for Herdr's icon on the banners, see [Build the notifier copies](../notification-badge/README.md#build-the-notifier-copies).

   It does not change your `keys.json`. To make Cmd-W open the close-tab dialog, add `"cmd-w": "mod.open:close-tab"` to its `global` section.

   If you already have a Glass layout whose pane header is `agent-chat-pane`, this step replaces that header with the `glass` mod.

3. Switch to it with `herdr-app do layout.switch '{"name":"glass"}'`, or pick "Glass" in Settings. Make sure `herdr-app status` lists no errors.

Herdr ships `sheet-side`, `files` and `changes`. One mod Glass uses is not in this repo, so the install step cannot bring it: `branch-pr`, the Pull requests card. Without it the card has nothing to show.

If you have `desktop-notifications` or `dock-badge` installed: Glass no longer uses them, because `agent-alerts` does their work. To remove them, delete their folders and their blocks from your other layouts.

Your own layout stays as it was. `ctrl-shift-l` switches back. To remove Glass, delete `glass.json` and `glass.svg` from `layouts/`, the two themes, and the `glass`, `glass-sidebar` and `side-panels` mods.
