# usage

A mod for [Herdr.app](https://herdr.dev). It shows plan usage for every Claude
Code and Codex account, every OpenCode Go subscription, and every Cursor,
GitHub Copilot, Grok, Kiro and Kimi CLI sign-in, on this computer and on every
connected remote machine, in the sidebar under the agents list.

![Usage](./preview.png)

The preview shows the block folded, then unfolded, with Claude, Cursor,
GitHub Copilot and Grok accounts and an unreachable remote. Herdr drew the
panels from made-up names and figures.

## What it does

- Finds every account by itself. You configure nothing.
  - **Claude Code:** each `~/.claude` and `~/.claude-*` folder that is signed
    in, plus `CLAUDE_CONFIG_DIR`. A folder signed in through the Claude
    Console, with a saved API key or a keyless Anthropic profile, shows as
    an account with no plan limits. The probe only checks that the key or
    profile is there, and never reads it out or sends it.
  - **Codex:** `~/.codex`, each `~/.codex-*` folder, and `CODEX_HOME`.
  - **OpenCode Go:** each OpenCode account that `opencode auth login`
    signed in, read with `opencode auth export`. One account and workspace
    shows once. An account without a Go subscription says so, greyed.
    OpenCode's other provider sign-ins are not shown.
  - **Cursor:** the account the Cursor CLI (`cursor-agent`) is signed in to.
    The Cursor desktop app's own sign-in is not read.
  - **GitHub Copilot:** each GitHub user the Copilot CLI (`copilot`) is
    signed in as, on macOS. Its token is read from the login keychain.
  - **Grok (unverified):** the account the Grok CLI (`grok login`) is signed
    in to, in `~/.grok/auth.json` or `GROK_HOME`. An xAI API key has no plan
    quota and is skipped. This support is built from public write-ups and
    has not been checked against a live Grok account.
  - **Kiro (unverified):** the account `kiro-cli` is signed in to, read from
    the CLI's own database with `sqlite3`. A machine without `sqlite3` says
    so. Built from public sources and not checked against a live account.
  - **Kimi (unverified):** the account the Kimi Code CLI (`kimi`) is signed
    in to, in `~/.kimi-code/credentials/kimi-code.json` or under
    `KIMI_CODE_HOME`. Its sign-in lasts about 15 minutes, so the account is
    often idle: it then shows its last figures dimmed and asks you to open
    Kimi. Built from public sources and not checked against a live account.
  - **Pi:** each Claude (Pro, Max or Team) and ChatGPT (Codex) plan that Pi
    is signed in to, in `~/.pi/agent/auth.json`, or `PI_CODING_AGENT_DIR`.
    Pi's API keys and other providers are skipped.
- Asks each machine with a small shell probe that Herdr runs there through its
  `exec`. Nothing is installed on a remote. The probe needs only `curl` and
  stock tools.
- Reads the same usage that each agent shows itself:
  - Claude accounts read Anthropic's usage endpoint, as Claude Code's `/usage`
    does.
  - Codex accounts read the endpoint Codex itself calls.
  - OpenCode Go reads OpenCode's Go usage API.
  - Cursor reads the usage summary that cursor.com's dashboard shows. Cursor
    does not document it, so it can change without notice.
  - Copilot reads the allowance that the Copilot CLI's own `/usage` shows.
    GitHub does not document this endpoint either.
  - Grok reads the billing endpoint the Grok CLI uses, as described by
    CodexBar and pi-subscription-usage. It is not documented by xAI.
  - Kiro reads the usage limits the Kiro CLI itself reads, as CodexBar
    describes. It is not documented by Kiro. The probe never runs `kiro-cli`,
    so a check starts no chat and spends no credits.
  - Kimi reads the Kimi Code usage endpoint, as CodexBar and Hermes describe.
  - Pi's sign-ins read the same Claude and Codex endpoints as above. A Pi
    Claude sign-in is named by Anthropic's profile endpoint, which Claude
    Code uses for its own account details.
- Keeps sign-in tokens safe:
  - A token goes from the keychain, the sign-in file or `opencode auth export`
    to `curl` on its input, and nowhere else. It is never in a process
    argument, a log or a file.
  - It never refreshes a token. A refresh would sign the agent out.
- Asks each machine every 15 minutes, and later when a vendor rate-limits it.
  The refresh button in the header asks every machine at once. While the
  window is hidden, it asks nothing.
- Keeps the last figures through a restart, and shows them dimmed when a newer
  check failed. It saves them, with the last history read, in files on this
  Mac that only you can read (see Saved figures below).
- Shares one ring entry per account it can draw under the shared key
  `usage.rings`, so another mod, such as the Glass sidebar, can draw usage
  without its own probe. Each entry has the account's product name, its logo
  and the logo's width per unit of height, the worst limit's used percent,
  the colour the mod gives that figure, the reset text, and whether the
  figures are stale. An account with no figures has a null percent and
  reset. Each entry also has `session` and `week`: the open 5-hour window
  and the open weekly window, each with its own used percent, colour and
  reset text, or null when the account has no such window open. Codex's
  per-model and code review windows count as neither. Each entry also has
  `credits`: the usage credits a Claude account spent beyond its plan
  limits, with a used percent, the colour of its Credits row and the reset
  date, such as "Dec 1", or a null reset when none is known. The percent is
  the share of the monthly spend cap used, or 100 when the cap is reached.
  With no monthly spend limit, it is the provider's own utilization figure,
  or 0 when the provider reports none. It is null when credits are
  off and the cap is not reached, when no credits were read, and for Codex
  and Copilot, whose credits have no used percent. Kept figures share their
  kept credits, under the same stale mark. Shared values persist and every
  mod can read them, so the entries carry no email, account label,
  organization, machine name or money amount.
- Is the only part of the mod that asks the machines and reads the history.
  The Usage window asks nothing itself. It shows what the block saved, and
  when a tab wants new history, it asks the block to read.
- Hands its figures to its own Usage window through the saved files and in
  memory, never through shared state. It saves them as soon as it starts and
  again when a check or a read starts and ends, whether or not Herdr draws the
  block. It shares only a count under `usage.changed`, which goes up when
  something new is saved, so an open window reads the files again and
  redraws. The count names no account, machine or project.
- With `"props": { "headless": true }` on its block, it still asks every
  machine and shares the ring entries, but draws nothing and never resizes
  its block. Give that block `"size": { "px": 0 }`.
- Another mod opens the Usage window with `run("usage.window")`, also while
  the block is headless. A key in `keys.json` can do the same with
  `"usage.window"`.

## The Usage window

A dialog in the middle of Herdr, 880 by 640 pixels, or smaller so that it
fits inside a small Herdr window. It dims the window behind it. Escape, the
round close button, or a click beside it closes it. Its content scrolls.

- **Top bar:** the title "Usage" at the left, the tabs Limits, Projects and
  Trends in the middle, and the close button at the right. The window opens
  on the tab chosen last while Herdr runs.
- **Limits:** a line for each machine that cannot be read, then one card per
  account in two columns of the same width, or in one column in a narrow
  window. Each card goes into the column that is shortest so far, so a short
  card leaves no empty space under it. A card has the account's
  logo, title and label, its plan in a pill, the machines it is on, its email
  address and the apps that use it. Then its reason when it failed, and each
  other machine's reason. Then one block per limit: its name and percent, a
  bar in the limit's color, and when it resets. Credits come last. Figures
  kept from an earlier check show fainter. The saved figures show as soon as
  the window opens, also after a restart. Figures older than two checks say
  when they are from, and so do dimmed figures: those of a machine whose
  check failed, that is unreachable or still connecting, and those an
  account kept from an earlier check. A machine with nothing saved says that
  it is checking while a check runs or is due, and that it is not checked
  yet when no usage block runs.
- **Projects:** what each account and each of its projects cost over the
  last 7, 30 or 90 days, from the agents' own records (see Usage history
  below). Choose the range at the top.
  - One group per account with use in the range, most expensive first. Each
    group is named as its chart in Trends is, and use in an agent folder
    that no signed-in account owns, such as OpenCode's, is a group of its
    own. A group shows its working time, tokens in and out, estimated cost
    and a bar by model, which add up its projects.
  - Every group starts closed. Click a group, or Tab to it and press Enter
    or Space, to open it and show one card per project under its figures,
    most expensive first: the project's name, working time, tokens in and
    out, estimated cost, bar and models. Several groups can be open at
    once. A group stays open through a change of range or tab, and in the
    next window, while Herdr runs. A closed group draws none of its cards.
  - A project used from two accounts has a card in each group, with that
    account's share of it. The groups add up to all projects.
  - Tokens in include cached tokens: cache reads and cache writes.
  - The bar splits the cost by model. All bars, groups and projects alike,
    share one scale: the most expensive group has the longest bar, and the
    bars of a group's projects together are as long as the group's bar.
  - Under the bar each model is named with its cost. A model keeps its color
    in every project: oranges for Claude Code, blues for Codex, green for
    OpenCode. Models past the first three Claude, two Codex or one OpenCode
    model are grey.
  - Two folders with the same name on one machine are two cards, each named
    with enough of its parent folders to tell them apart, such as `a/shop`
    and `b/shop`.
  - One folder of a name on each machine is one card, even under different
    folders. When one machine has several folders of that name, a folder on
    another machine joins the one whose path ends the same way, the same
    full path first, and stays its own card when only the name matches. No
    two cards in one account share a name. A project used from two accounts
    has a card of the same name in each.
  - A model without a list price is named and shown as "no price". When an
    agent recorded a cost for part of its use, that part counts and shows
    with a "+". A cost that leaves anything out ends in "+".
  - A line names each machine that is being read, that failed, or that Herdr
    cannot reach, each agent folder that could not be read, and a read that
    ran out of time, with what to do. When the figures are incomplete, an
    empty range says so.
- **Trends:** use per day over the last 7, 30 or 90 days, from the same
  records and the same reads as Projects. Choose the range, and Cost or
  Tokens, at the top.
  - A wide chart for all providers, then one chart for each account with
    use in the range, most expensive first, two to a row, or one to a row
    in a narrow window. Each account chart is named as its Limits card is,
    by its title, label and plan, so two accounts of one provider stay
    apart. When two accounts would still read the same, such as two seats
    in one organization on one plan, each also shows its email, as its
    Limits card does. Use in an agent folder that no signed-in account
    owns, such as OpenCode's, has a chart named by its app, "no known
    account" and its folder, with the machine
    first when Herdr lists more than one. The account charts add up to the
    total. Each chart has its total and its own value scale.
  - One bar per local day, split by model, with each model in the color it
    has in Projects. Grey models share one part on top. The legend names
    every model in the order the bars stack them, from the bottom, and
    outlines a model with no price, as Projects does.
  - The line is the 7-day average of all the chart's use in that week. It
    uses the days before the range when they were read, and is left out
    where a day of its week was not. It ends at yesterday, and today's bar
    is fainter, because today is not over.
  - In cost, a week whose use has no price has no average, and an average
    that leaves unpriced use out ends in "+".
  - Use dated after today, from a machine whose clock is ahead, counts as
    today, in Trends and in Projects.
  - Claude Code deletes old session files. When a machine's Claude Code
    records were read in full and one is from before the 90 days read,
    every day of the read is known there. Otherwise its use before its
    earliest record read on any machine is not known: those days have no
    figure and no average, and a line says when the average starts and
    why. An account chart judges this from its own folders alone. The tab speaks of a first Claude Code record, in a mark, a line
    or a day, only for a machine whose records were read in full and hold
    nothing older. That machine gets a dashed mark, on the total and on the
    chart of the account or folder the record is in, and a line that names
    it when its first record lies inside the range, so a rise there
    explains itself. That machine gets no mark when its records were read
    only in part, are still being read, or the scan does not say whether
    older ones remain. The days not known give the first record as their
    reason only when every machine Herdr lists was read in full. A machine
    read in part, failed, still being read or not read yet makes the
    reason that the records could not all be read, even when it has no
    Claude Code use in the 90 days. Codex and OpenCode keep their records, so their empty days are
    real zeros, with no mark.
  - Limit: when one machine's Claude Code records start later than
    another's, its earlier use is missing from the days between, and only
    its mark tells.
  - Tokens are tokens in, cached ones included, plus tokens out. The totals
    match the Projects tab for the same range.
  - Point at a day, or Tab to a chart and press Left or Right, to read that
    day's date, total, average and figure per model in every chart.
  - The lines about unread machines, folders, reads out of time and
    unpriced models are the same as on Projects.
- **Keyboard:** the window takes the keyboard when it opens. Tab moves
  between the tabs and the close button, and Enter or Space uses the one in
  focus. Left and Right change the tab. On Projects and Trends, Tab also
  reaches the range, and Left and Right on it change the range. On
  Projects, Tab then reaches each account group in the order they show,
  and Enter or Space opens or closes it. Right opens a group and Left
  closes it, and neither changes the tab there. A change of tab moves the
  keyboard to the new tab. When a group leaves, such as
  after a change of range, the keyboard moves to the group in its place.
  On Trends,
  Tab then reaches Cost and Tokens and each chart, the total first and then
  the accounts in the order they show. When an account chart leaves, such
  as after a change of range, the keyboard moves to the chart in its place,
  or to the window when no chart is left. Left and Right on a chart
  pick a day, and Home and End pick the first and the last day. Up and Down scroll a
  short step and Page Up and Page Down about a screen, from wherever the
  view stands, also after a wheel scroll. Home and End go to the top and the
  bottom. Escape closes the window. Each tab, the close button, each card and
  each bar has a spoken label. A Projects group says its account, its
  figures, how many projects it has and whether it is open.

## Saved figures

The block saves its last good figures, so the Usage window shows them at
once, also after Herdr restarts or the mod reloads.

- They are in `~/.cache/herdr-usage/` on this Mac, the scanner's own folder,
  whatever `XDG_CACHE_HOME` says. The block makes that folder readable by you
  only before it writes a file there, and each file is readable by you only.
- `saved.json` holds each machine's limits and accounts, with each account's
  email, label, organization, config folder and key id, the machine's host
  name, and each machine's history state: when it was read, and whether a
  read runs or failed. It also holds when each running block was last heard
  from. Each `history-<hash>.json` holds the last good read of one machine:
  counts, times, model names, project folders, the agent home folders the
  figures came from and the agent folders it could not read, in a short
  form. Only known fields are kept, so no file holds a
  token, a prompt or a reply.
- A running block saves a small sign of life every 2 minutes. It does not
  raise the `usage.changed` count, so no mod redraws for it. An open window
  reads the file once a minute. A window that has not heard from any block
  for 5 minutes, as after a crash or a quit, stops showing checks and reads
  as running.
- Each save reads `saved.json` first, so it keeps the newer figures and
  history state that a block in another copy of the mod's code saved.
- A block that closes waits for its last save. A check it started but never
  got an answer to does not hold back the next block, but a wait that a
  vendor asked for still counts.
- When a machine has been gone from Herdr's machine list for 10 minutes, its
  saved figures are removed. A machine that is offline or still loading
  stays in the list, so its figures stay. A list that holds no remote
  machine at all, as when Herdr loses its connection, removes nothing, and
  the 10 minutes start over. So a machine you take out while it is your only
  remote keeps its saved figures.
- A file is written in full and then moved into place, so a reader never
  sees half a file. `saved.json` names a history read only once that read's
  file is in place. A read of one machine larger than 1 MB is not saved, and
  the window then keeps showing the last read that was saved.
- A file that is missing, cut off, from another version or dated in the
  future counts as nothing saved, and the tab behaves as it does after a
  first start. So does a history file saved before figures named their home
  folder: the next read replaces it.
- Figures saved in the mod's `localStorage` by an earlier version show after
  the update, move to `saved.json`, and are then removed from
  `localStorage`.
- Delete the folder to start over. The folder also holds the scanner's
  state for this Mac, so the next read of this Mac is a full first read
  again, which can take one to three minutes. After a restart, the window
  has no saved figures to show until the first check and read end.

## Usage history

`scan.py` adds up token, time and cost figures from the records the agents
keep on disk. The Usage window's Projects and Trends tabs draw them.

- It runs only while the Projects or Trends tab shows, or up to 2 minutes after the
  tab last asked, at most one read per machine at a time. The first read on a machine can take about a minute. Later reads
  take about 2 seconds and read only what is new. While the tab is open it
  looks for new history every 5 minutes, and shows the figures it has until
  the new ones arrive. Only a machine with no figures yet shows the line for
  a first read. A later read shows a small reading line and keeps the
  figures in place.
- The window opens on the last saved history, also after a restart. It
  asks for a read only when one is due: when that history is more than 5
  minutes old, when the last read ran out of time with files left, a minute
  after a failed read, or when the machine has no history yet. History more
  than 10 minutes old says when it was read.
- When a read is already running on a machine, such as one left from before
  Herdr restarted, the tab shows that machine as reading and tries again
  every few seconds, so its own read starts within about 10 seconds of the
  other one ending. When busy answers keep coming for more than 5 minutes,
  with no pause in the tries, the tab shows a fault.
- A read ends itself after 280 seconds wherever it is, also when Herdr has
  quit, so it frees the machine before Herdr's own 5-minute limit. What it
  saved stays, and the next read goes on from there.
- The block saves the last good read of each machine (see Saved figures
  below). Nothing that names a project or a folder goes to the mod's storage
  or Herdr's shared state.
- Not covered: usage older than 90 days, what your plan actually bills,
  working time per model, working time in Trends, Claude Code use whose
  session files it deleted, and agents that keep no token records.
- It reads Claude Code's and Codex's session logs and OpenCode's database.
  Cursor, GitHub Copilot, Grok, Kiro, Kimi and Pi keep no token records it
  can read.
- It runs on each machine through Herdr's `exec`, at low priority. It needs
  Python 3.7 or newer. A machine without it says so, and so does an agent
  folder or file it cannot read, and names it.
- A project is a repository, its worktrees included. A folder outside any
  repository counts at two levels below your home folder, so
  `~/Documents/Notes/Drafts` counts as `~/Documents/Notes`. Work in a
  temporary folder counts toward the folder its session started in.
- Time is the agent's working time: the steps between a session's records,
  leaving out any pause longer than 5 minutes. Within one main session, its
  sub-agents included, each moment counts once, so a sub-agent's work and the
  main session's wait for it are not added together. Separate main sessions
  add up. Time is given per day, agent, home folder and project, not per
  model.
- Each figure and each moment of working time names the agent home folder
  it came from, such as `~/.claude` or `~/.claude-insight`, so two Claude
  Code homes on one machine give two sets of figures. A response and its
  moments of work copied into a second home still count once, both toward
  the home of the file the scanner first saw last. Each home also says
  whether it holds records older than the read, and lists every spelling it
  was found under, such as a link or `CLAUDE_CONFIG_DIR` with a trailing
  slash. A home the scanner no longer sees but whose records it keeps is
  listed too.
- The window sums the figures per account. A figure counts toward the
  account its home folder is signed in to now, as the last check found it:
  no record in the logs names an account, so use from before a folder
  changed its sign-in counts toward the new account. One account signed in
  on several machines, or in several folders, is one account, as in Limits.
  A home with no sign-in, a home no check has named yet, and OpenCode's
  database, which belongs to no probed account, each make a group of their
  own, named by the agent and the folder, so the groups add up to the
  totals. Figures kept from before this version whose session file was
  already gone have no known folder, and make a group named by the agent
  alone. The groups and their names stay in the window's memory and never
  reach shared state or a saved file.
- It only reads the agents' folders. It keeps its own state in
  `~/.cache/herdr-usage/`, or under `XDG_CACHE_HOME`, readable by you only,
  so a later scan reads only what the agents wrote since. Delete that folder
  to start over. On this Mac that also removes the saved figures (see Saved
  figures above).
- The state holds counts, times, model names, project folders and agent home
  folders. No prompt, reply or email is kept. A state from the version
  before figures named their home folder keeps its figures and working
  time: those of a file the scanner still knows get that file's home, and
  those of a file already gone keep no home. This keeps the days of session
  files that Claude Code has already deleted. A folder not seen during the
  update is read again when it is back. Older states are dropped and built
  again.
- Cost is an estimate at the providers' public API list prices, kept with
  their source page and date in `prices.js`. Fast mode and long prompts take
  their own rates where the page lists them. OpenCode's own recorded cost is
  used as it is. A recorded cost of 0 counts as no recorded cost, and that
  message takes the list price. A model with no list price is named, never counted as free.

## What each row means

The block starts folded. Click the "Usage" header to unfold it, and click it
again to fold it. The block remembers the choice. Click a mark in the folded
row, a card in the unfolded list, or a row on the narrow rail to open the
Usage window.

The block sets its own height. Folded, it is as tall as its header and its
rows of marks, and the lists above it take the rest of the sidebar. Unfolded,
it grows to fit every card, up to one third of the window's height, and past
that the cards scroll inside it. On the narrow rail it is as tall as its rows.

One account signed in on several machines is one account here: the mod
matches the agent, the email address and the organization, and shows the
figures from the newest check. When the same account fails on another
machine, that machine's reason still shows on the card and on hover.

Each account is named by what its plan is:

- **Model-provider plans:** a Claude account signed in with a claude.ai
  subscription is titled `Claude` and a Codex account signed in with ChatGPT
  is titled `ChatGPT`, with the plan alone in the pill, such as
  `Claude · Max` or `ChatGPT · Plus`. A Claude Code folder signed in through
  the Claude Console is billed through the Claude API and has no plan
  limits, so it is titled `Anthropic API`, whether it signs in with a saved
  API key or a keyless Anthropic profile. A Codex folder that signs in with an
  API key is billed through the OpenAI Platform and has no plan limits, so it
  is titled `OpenAI API`. A line under the machines names every
  app the account was found through, such as "used by Claude Code · Pi". A
  Pi sign-in to the same account as Claude Code or Codex folds into it.
- **App plans** keep their app's name: OpenCode Go, Cursor, GitHub Copilot,
  Grok, Kiro and Kimi, with no used-by line.
- The account's own label, such as the organization or the email's local
  part, shows beside the title, so two accounts of one provider stay apart.

- **Folded:** one mark per account, in one row. Claude Code accounts come
  first, then Codex, OpenCode Go, Cursor, Copilot, Grok, Kiro and Kimi. Each
  mark shows the account's tightest limit:
  - **Claude:** the Claude starburst alone, square. The whole logo takes
    that limit's color, so it turns from green to red as the limit is used.
    It is grey when the account is idle with no figures, and in the alert
    color when it has an error. The shape is the Claude icon from LobeHub's
    icon set (MIT), because Herdr's own Claude icon is the Claude Code
    mascot.
  - **Anthropic API:** a Claude Console folder is the Anthropic logo alone, as
    tall as the Claude logo, in grey, because it has no plan limits. The
    shape is the Anthropic icon from LobeHub's icon set (MIT), cropped to
    its bounds, because Herdr has no Anthropic icon of its own.
  - **ChatGPT and OpenAI API:** the OpenAI blossom alone, as tall as the
    Claude logo, with no square behind it. ChatGPT's own logo is this
    blossom, so a ChatGPT sign-in and an API-key folder share the mark and
    differ by their title. The whole logo takes that limit's color, so it
    turns from green to red as the limit is used. It is grey when the
    account is idle or has no plan limits, as an API-key folder has, and in
    the alert color when it has an error. The shape is the OpenAI icon from
    LobeHub's icon set (MIT), because Herdr has no OpenAI icon of its own.
  - **OpenCode Go:** the OpenCode logo shape, drawn the same way as the
    OpenAI logo. The shape comes from Herdr's own OpenCode icon, from
    LobeHub's icon set (MIT).
  - **Cursor:** the Cursor logo shape, drawn the same way. The shape comes
    from Herdr's own Cursor icon, from LobeHub's icon set (MIT).
  - **GitHub Copilot:** the Copilot logo shape, drawn the same way, from
    Herdr's own Copilot icon, from LobeHub's icon set (MIT).
  - **Grok:** the Grok logo shape, drawn the same way, from Herdr's own Grok
    icon, from LobeHub's icon set (MIT).
  - **Kiro:** the Kiro ghost without its purple square, drawn the same way,
    from Herdr's own Kiro icon.
  - **Kimi:** the Kimi logo shape in one color, drawn the same way, from
    Herdr's own Kimi icon, from LobeHub's icon set (MIT).
  - An account that shows kept figures keeps its last color, dimmed.
  - Hover a mark for the account's title, plan, label and machines, the apps
    that use it, every limit with its percent and reset, its credits, and the
    reason when it failed.
  - A machine that cannot be read, or is still being checked, is a small chip
    after the marks. Hover it for the machine and the reason.
- **Unfolded:** a line for each machine that cannot be read, then one card per
  account. Each card is filled with the same color as a terminal pane's
  background. When the theme's `background` is translucent, as in the Glass
  themes, the cards take the theme's `surface` instead.
  - **Card head:** the account's mark, its title, the plan name in a pill, and
    its label. The label comes from the email address or the organization.
    Hover it to see the email address.
  - **Machines:** a muted line naming every machine the account is signed in
    on. A machine where it failed is marked with "!", unless the reason is
    quiet, such as idle. Its reason shows on its own line, such as "studio:
    The login keychain is locked".
  - **Used by:** for a Claude, Anthropic API, ChatGPT or OpenAI API account, a
    line naming the apps that spend it, such as "used by Codex · Pi".
  - **One row per limit:** the name, a short bar in the limit's color, the
    used percent and the reset.
  - **Claude Code rows:**
    - **5-hour:** the session limit, and the time left until it resets. "not
      started" means no session runs yet.
    - **Weekly:** the weekly limit, and the day and time it resets.
    - **A model name**, such as Opus: that model's own weekly limit. The
      Sonnet-only limit shows only for Max, Team and no-plan accounts, as
      `/usage` shows it.
    - **Credits:** used percent of usage credits, with the amount used, the
      cap and auto-reload on the line below. Then, when it applies, "Resets
      Dec 1", or "You've hit your monthly spend limit" with the bar full.
      "off" with a reason when credits are off. Only plans with credits show
      this row.
  - **Codex rows:**
    - One row per limit window, named by its length, such as 5-hour, Weekly
      or 30-day. A named limit, such as Code review, gets a small heading.
    - **Credits:** the balance, "available" or "unlimited".
  - **OpenCode Go rows:** 5-hour, Weekly and Monthly, each with its share of
    the Go allowance used and when it resets. A window OpenCode reports as
    rate limited shows full.
  - **Cursor rows:** Plan, the share of the plan's included usage, and API,
    the share of the separate API bucket. Both reset at the end of the
    monthly billing cycle, shown as a date.
  - **GitHub Copilot row:** Credits when GitHub bills the plan in AI credits,
    or Premium for premium requests: the share of the monthly allowance used,
    and when it resets. An unlimited plan shows "unlimited" instead.
  - **Grok rows (unverified):** Weekly, the share of the SuperGrok weekly
    pool used and when it resets. An account billed only monthly shows a
    Monthly row instead.
  - **Kiro row (unverified):** Credits, the share of the month's plan credits
    used, not counting overage, and the date they reset.
  - **Kimi rows (unverified):** 5-hour, Weekly and Monthly, as the account
    has them. Plans bought after Kimi's new plans have no Weekly row.
- **Colors:** each mark, bar and percent blends smoothly by its own percent,
  from bright green at 0% through yellow at 50%, orange at 75% and bright red
  at 90%, to burgundy at 100%. A limit the vendor flags as a warning takes at
  least the 75% color, and any stronger flag at least the 90% color. Light
  themes get a darker blend of the same colors, so yellow stays readable.
- **Narrow rail:** below 160 px wide the block shows one number per account:
  its tightest percent. An account in error shows its kept percent, dimmed,
  or "!" when it has no kept figures. "×" or "…" marks a machine that cannot
  be read. Hover any of them for the whole account or the reason. A dash
  means no limit is open, for example because every limit has reset, or that
  an idle account has no figures yet.

## When a row shows a reason

Each failure shows on its own row when the block is unfolded: a machine's
on a line at the top, an account's on its card, and the same account's
failure on another machine on that card too, named by the machine. When the
block is folded, each shows on its mark's or chip's hover. Every other row
still shows.

| Reason | What to do |
| --- | --- |
| Idle since a time, open Claude Code or Codex to refresh | The token expired because the agent was not used. Open that agent once. An idle time before today carries its date. |
| Rate limited, retrying at a time | Wait. The mod asks again at that time. |
| The login keychain is locked | Unlock the keychain on that machine. |
| Sign-in rejected, sign in again | Run `/login` in Claude Code, or `codex login`. |
| Not signed in, or no sign-in found | Sign in to that agent on that machine. |
| OpenCode rejected the sign-in | Run `opencode auth login` again. |
| This OpenCode account has no Go subscription | Nothing to do, or subscribe to Go in OpenCode Console. |
| OpenCode could not list its stored sign-ins | Run `opencode auth list` on that machine to see why. |
| The Cursor CLI is not signed in | Run `cursor-agent login` on that machine. |
| Cursor rejected the sign-in | Run `cursor-agent login` again. |
| The Copilot CLI is not signed in | Run `copilot login` on that machine. |
| GitHub rejected the Copilot sign-in | Run `copilot login` again. |
| This account has no Copilot access | Nothing to do. The mark stays grey. |
| Copilot sign-ins are read only on macOS, or only for github.com | The probe cannot read this sign-in yet. |
| The Grok CLI is not signed in | Run `grok login` on that machine. |
| xAI rejected the Grok sign-in | Run `grok login` again. |
| The Kiro CLI is not signed in | Run `kiro-cli login` on that machine. |
| sqlite3 is not installed | Install `sqlite3` on that machine to see its Kiro account. |
| Kiro counts bonus credits into this account's usage | The plan's share cannot be read while bonus credits are in use. |
| The Kimi CLI is not signed in | Run `kimi` on that machine and sign in. |
| Idle, open Kimi to refresh | Kimi's sign-in expires after about 15 minutes. Run `kimi` to renew it. |
| Idle since a time, open Pi to refresh | Pi's sign-in token expired. Use Pi once. |
| Codex keeps the sign-in in the keyring | The probe reads only `auth.json`. Use the file store to see this account. |
| API key, Claude Console, or no plan limits | Nothing to do. That account has no plan limits. |
| The sign-in is in a form the probe does not know | Sign in to that agent again. |
| The usage request failed, or returned an HTTP error | A network or vendor problem. The next refresh tries again. |
| curl is not installed | Install `curl` on that machine. |
| Unreachable | Herdr cannot reach the remote. Its last figures stay, dimmed. |
| The probe exited with a code, or timed out | Shown on the machine's row. The other machines still show. |
| The probe script is missing | Install the mod under the folder name `usage`. |

## Install

Your Herdr agent can install it for you. Give it this folder's address,
https://github.com/mike-bronner/herdr-extensions/tree/main/usage.

1. Copy `mods/usage` to `~/.config/herdr-app/mods/usage`. Keep the folder name
   `usage`: the mod reads its probe from `mods/usage/probe.sh`.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/usage
   ```

3. In the layout you use, `~/.config/herdr-app/layouts/<name>.json`, find the
   node with `"id": "sidebar-lists"`. Add this block to its `children`, after
   the `agents` block:

   ```json
   { "id": "usage", "type": "block", "content": { "mod": "usage" }, "size": { "px": 70 } }
   ```

   Give the block a `px` size and no `min`, because the mod resizes it with
   `layout.resize` as it folds and unfolds. A `min` above the folded height
   leaves empty space under the marks. The other blocks in the column need a
   `weight` size, so they take the space the block frees.

4. Make sure the layout loads: no `layout.error` appears, and
   `herdr-app status` lists no errors.

To remove it, delete the block and the folder.

## Requirements

- Built and tested against Herdr.app 0.1.18.
- On each machine: `/bin/sh`, `curl`, and stock tools such as `awk`, `sed` and
  `base64`. On macOS, the `security` tool reads Claude Code's keychain.
  On other systems, or when the keychain holds no sign-in, the probe reads
  Claude Code's `.credentials.json` file.

## Tests

The tests stub Herdr's modules, so they need Node.js but not Herdr. They
passed on Node.js 24.20.0. They never read your keychain, your sign-in files
or an agent CLI you installed: the probe tests use stand-ins, and on macOS a
sandbox refuses the real ones.

```sh
npm test
```

To build the mod again from a description, read [RECIPE.md](RECIPE.md).
