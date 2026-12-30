# agent-chat

A mod for [Herdr.app](https://herdr.dev) that runs Claude Code sessions as
chats. Each chat pane talks to a host process that runs Claude Code through
the Agent SDK in stream-json mode, the way the Claude desktop app does.

This folder has two mods:

- `mods/agent-chat`: the chat pane, and the block copy that does the
  chats' housekeeping (see "The block copy"). Its `host` folder holds the host,
  `host.mjs`, which the mod installs on each machine that runs a session.
  [docs/host-protocol.md](docs/host-protocol.md) is the contract between
  the mod and the host, and [docs/stream-findings.md](docs/stream-findings.md)
  holds the measurements it rests on.
- `mods/agent-chat-pane`: a copy of Herdr's `sheet-pane` header with a
  Chat | Terminal switch, and the palette's **Continue in chat** and **New
  chat tab**. These are the ways into a chat, beside the **New chat** pane
  (see "Start a chat in a project") and the `open` request that other mods
  use (see "Open a tab or space with a chat").

Other mods can read each chat's status. "Chat status for other mods" below is
that contract.

## What it does

- Starts a Claude Code session in a chat pane, on this computer or on
  another machine Herdr reaches. The session runs in a host under
  herdr-core, so it keeps running when you close the Herdr window, and the
  chat attaches to it again when you open it.
- Ends the session's host and its Claude Code when you close the last tab
  or pane that shows the chat. About 10 to 15 seconds after the close, the
  layout's agent-chat block, a running chat pane or an `agent-chat-pane`
  header ends the host with
  `hc kill`. A host that a switch or a takeover hands over, or that another
  chat pane still shows, keeps running. A host whose turn runs, or that
  waits on a question or a permission, keeps running too, and ends 10 to
  15 seconds after its turn ends.
- Ends extra hosts for one session. When two or more hosts serve the same
  session on one machine for 30 seconds, as after a crash, a mod reload or
  a start race, the sweep keeps the newest and ends the rest. A host that
  outlives its startup lock check holds the session's lock, so the newest
  is the one that writes. When the newest cannot be told, it ends none.
  The sweep ends only hosts that agent-chat started, never herdr-chat's or
  a terminal's Claude Code (see "A closed chat pane" and "Duplicate hosts"
  in `docs/host-protocol.md`).
- Shows your prompts and Claude's replies in full, rendered as Markdown.
  - Your prompts show as chat bubbles on the right, in a very pale blue.
    Each of Claude's replies shows as the same bubble on the left, in a
    very pale gray, for the whole chat. Both bubbles fit their text, up
    to four-fifths of the reading width. A reply stays a bubble after
    Claude goes on to call a tool, start a sub-agent or send a message.
    Both tints are mixed into the theme's background, so they stay pale
    in a light theme and subtle in a dark one. When the theme's background
    is translucent, as in the Glass themes, the chat paints the theme's
    `surface` color in its place, and the tints mix into that. Thinking,
    tool calls, commands and sub-agents have no bubble, so the
    conversation stands out. Claude's errors have a muted background.
  - Claude's replies have the same text size as your prompts. Folded
    lines have smaller, lighter text, so the replies stand out. A
    sub-agent's replies are smaller and lighter than Claude's own.
  - The chat is about 80 characters wide at most, centered in a wide pane.
  - A shell line shows its command in a shell code block with syntax
    highlighting, and its output under it. Long output shows its first
    lines, and **Show all**, or `m`, shows the rest.
  - Each code block has a header row that names its content type: the
    fence's language, "shell" for a shell command, "diff" for an edit's
    change, or "plain text" when none is known. A tool call's block also names its field, such as
    "Command · shell".
  - The header holds the block's **Copy** button, which puts its code on
    the clipboard, without the fence. A shell command and its output each
    have their own, and output copies whole even when it shows cut. The
    button says "Copied", with a check icon, for a moment.
  - A click on a link in a message opens it in your default browser when
    it is an `http://` or `https://` address with a host. This holds in
    your prompts, Claude's replies, tool calls, sub-agents and every other
    message text. A link with another scheme, such as `file:`, `mailto:`
    or an app's own scheme, a relative or file path, and a malformed
    address open nothing, because a reply can carry a link from a page
    Claude read. An address with a space, a control character or a
    character that reorders text opens nothing either. When an allowed
    link does not open, an error notice names it.
  - Text you can read in a message can be highlighted: your prompts,
    Claude's replies, code blocks, thinking, a tool call's details,
    errors, answered questions, and the notices above the message box
    and in the Ended bar. The question and approval cards above the
    message box copy the same way: a question, its options and their
    descriptions and previews, and an approval's title, asker, the
    command, file path or other input it shows, and the rule Always
    allow saves. Each run of input lines in one color is one block, so
    a command of several lines can be highlighted whole. An answered
    question's folded line copies only its picks: open it to highlight
    the rest.
    Text from Claude and its tools shows and copies with every line
    break, blank line and space kept, so a mockup or a command reads
    as it will run.
    When a selection settles, its text goes on the clipboard, as in a
    Herdr terminal. Herdr's `copy_on_select` setting turns this off when
    set to `false`. A blank or cleared selection leaves the clipboard as
    it was. The message box and the other fields you type in copy
    nothing when you highlight in them, so a paste can still replace
    what you selected.
  - A drag that highlights text does not count as a click on its row,
    so it does not fold, open or select the row. On a card, a drag that
    highlights text does not pick an option, switch a question, or press
    a button, so it never answers, allows or denies. A plain click still
    does.
  - A shell line you ran from the pane says whether it worked, its exit
    code when it failed, and how long it ran. A shell line read back from
    the session's history shows no outcome, because the history does not
    hold it.
- Folds thinking, tool calls and sub-agents into one line each, with an
  icon, a spinner while they run, and their status. Open a line to see its
  detail. A sub-agent opens to its own steps.
  - Two or more tool calls and thinking in a row fold under one line
    that counts them, such as "Ran 2 shell commands, read 1 file". Open
    it to see each call on its own line. A prompt, a reply, a question,
    an error, a sub-agent or any other row ends the run. A run with a
    failed call says how many failed.
  - While the session works, the run at the end of the newest turn
    shows open, so you see each call as it happens. It folds when the
    session goes idle. If you close it, it stays closed.
  - Each tool call, sub-agent and message line ends with a check icon
    when it worked, or a cross icon and "failed" when it failed, and
    with how long it ran. The time runs from the call to its result,
    both as Claude Code wrote them. When the call or its result has no time, or
    a sub-agent ran in the background, the line shows no time.
  - While Claude's own turn runs, a running call counts its time so far.
    A call left running in an ended or idle session, or after Claude's
    turn is over, shows no time.
  - When a chat ended and its session cannot be resumed, nothing will
    finish a call that was still running. Such a call, a run that holds
    it, and a sub-agent left running show a still dash icon in place of
    the spinner, in the muted color. The dash means the call was
    interrupted: it neither worked nor failed. It sits where the check
    and the cross sit, so the times still line up. While Claude's own
    turn runs, running calls keep their spinner.
  - When a chat ended and its session can be resumed, a call left
    running keeps its spinner and shows no running time. If Claude's
    turn was over when the chat ended, a background sub-agent's row keeps
    its still clock icon instead.
  - A folded failed call shows the first lines of its error under its
    line, such as the exit code and the error output of a Bash command.
    Open the call to see the whole error.
  - The text a skill loads stays inside its Skill call. Open the call
    to read it.
  - An open call shows its input and result in readable form: Bash shows
    the command in a shell code block with syntax highlighting and its
    output in a block of its own, Read, Write and Edit show the file and the
    change, and any other tool shows its input as names and values.
  - **JSON**, or `v`, shows an open call as JSON in a code block.
    **Readable view**, or `v` again, goes back.
  - An open row shows its first 40 lines or 4000 characters. **Show all**,
    or `m`, shows the rest.
  - While a Bash command runs for more than a few seconds, its open row
    shows the newest lines of its output, about once a second. **Show
    all** shows the last 8 KiB. The command's result takes their place
    when the command ends.
- Shows images as small thumbnails. A click shows the whole image over the
  pane, scaled to fit. A click or `z` shows a large image at full size, and
  the wheel or the arrow keys scroll it. The close button or Esc closes the
  view.
  - Pasted images and images in a tool's result show in their rows.
  - A Markdown image on a line of its own shows when it points at a PNG,
    JPEG, GIF, WebP or SVG file on this computer. The path can be absolute,
    `~/`, `file://`, or relative to the session's folder. The pane never
    loads an image from the network. Inline code and `<…>` links show
    as written, except in three places, where an image's `![` inside
    them shows as `!\[`. One is a paragraph that holds a `|`, which a
    table could split. Another is a `<…>` link that holds a backtick. The
    third is anywhere after such a link, or after a `[`, `]`, `<`, `>` or
    an unclosed backtick, in the same paragraph. So a parser that reads
    the paragraph another way still finds no image there.
  - A prompt that names an image file by its absolute path shows a
    thumbnail of that file under the prompt's text, which stays as typed.
    The path can be in quotes or bare, with spaces in the name, or with
    shell-escaped spaces such as `Screenshot\ 1.png`. The file must end in
    `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` or `.svg` and hold an image.
    A missing file, a file of any other kind, or a relative path
    shows nothing extra.
  - In a remote session, the pane does not look up a Markdown image or a
    prompt's path on this computer. The Markdown line stays text, and the
    prompt shows no thumbnail.
  - The pane refuses a file that declares more than 16384 pixels on a side
    or 40 million pixels in all, and an SVG that refers to anything outside
    itself. Those show as their Markdown text.
  - The newest 48 images in the shown rows get thumbnails. Older ones show
    as `[image]`.
- Lists the agents below the message box: Claude first, with its current
  step, then each sub-agent and background task with what it does, its
  status, tokens, estimated spend and run time.
  - The summary of the agents sits on the line right below the box, on
    the left, with the branch on the right and no divider before the
    rows. With no box, as after the chat ends, the summary sits above the
    rows.
  - A finished agent shows only its green check, with no "done" word
    beside it. A screen reader reads the check as "done". A failed,
    interrupted or waiting agent still names its status in words.
  - Tokens, spend and run time each line up in their own column.
  - A hover on the spend shows what it means, and the agent's estimated
    cost. The hover shows the cost also when the spend is still a dash.
  - The cost is the agent's tokens at a dollars-per-token rate taken from
    Claude Code's own cost per model in each turn's result: the rate of
    the model the agent ran on, or the session's blended rate when that
    model is unknown. It shows with `≈`, and the hover leaves it out until
    the first result gives a rate.
  - The spend is the agent's whole run: the tokens of each of its
    messages, counted once, at the rate for that message's model. The
    host counts the tokens from Claude Code's own transcripts, the
    session's file and each sub-agent's file, and keeps the totals in
    `state.json` across restarts. It shows with `≈`, and as a dash until
    a rate exists.
- Shows in the message list only that Claude's own turn runs, which is
  also when a message you send waits in the queue. Sub-agents show in
  the agents list below the message box, not in the messages.
  - While Claude's turn runs and no row of its own shows a running step,
    the list ends with a live line, such as `⠋ Claude is working`. It
    shows between a sent message and the first output, and while Claude
    thinks between steps. A row of Claude's own running call, such as a
    tool or a sub-agent it waits for, shows the step instead, with no
    second line. A row for work that runs in the background does not
    count as Claude's step.
  - The line never names a sub-agent, its step or a count of them.
  - It goes when Claude's turn ends, while a question or approval card
    waits, and when the chat ends.
  - A message waiting in the queue is no turn of Claude's yet. While it
    waits, a running row of the turn before it still counts as Claude's
    step, so no second line shows beside that row.
  - Once Claude's turn is over, nothing in the message list moves. Only
    the row of a sub-agent that still runs in the background keeps a
    still clock icon in place of its spinner, with no running time. A
    command started in the background shows as done once it started.
  - It is no message row: selection, the keys and copying skip it, and
    the chat still stays at the bottom.
  - A host before 1.21.0 does not tell the pane when Claude's own turn
    runs, so with such a host the line never shows and running rows keep
    their spinner as before.
- Shows each question Claude asks as a raised card that slides up from
  behind the message box and pushes the chat up as it rises, so no entry
  hides behind it. The card rises once Herdr reports its size. If Herdr
  reports no size within a second, the card shows at its own height
  without the slide, so a missing size cannot hide it. The chat above the
  card still scrolls from its first entry to its last, and a chat that
  follows its end keeps its newest entry in view as the card opens and
  closes. The card lies in front of the chat,
  with its shadow on it, and behind the message box panel, which hides the
  card's lower edge. The message box looks the same with a card open as with
  none. The card shows every
  option, its description and its preview, single or multiple choice, and
  a row to type your own answer. A sub-agent's question names that agent.
  - A click on a single-choice option, or Enter on any option, answers the
    question. There is no separate Submit press.
  - A multiple-choice option toggles on a click or Space. **Send answer**,
    or Enter on an option, sends the options that are on.
  - Enter in the own-answer row sends the typed answer.
  - A call with several questions shows one question at a time, under a
    row of tabs. An answer moves to the next question that has no answer,
    and the last answer sends them all. On a multiple-choice question that
    is not the last, the button reads **Next**.
  - **Cancel question** denies the question.
  - The card slides back down behind the box as soon as you answer, and the question's row
    shows again when Claude Code takes the answer. When the host refuses
    the answer, the answer cannot be sent, or the host does not confirm it
    within 30 seconds and one more read of the host does not show it, the card comes back with the reason, but only while the host still lists the question. When another chat pane answered first, Claude withdrew the
    question, or the host ended, the card slides down and the chat says why.
  - The cards follow the host's open requests on every read of its `state.json`. A card the host no longer lists
    closes, and a request the host lists with no card opens one, even when the pane missed the host's log lines.
  - A new card takes the keys, so Enter answers the newest question.
- Shows each permission request as an approval card, which slides up and
  down the same way. It names the tool, and
  the agent when a sub-agent asks, and shows the input in short form: the
  Bash command, the file path, and an edit's removed and added lines, then
  every other input field. Each line of the file shows as one line, also
  in a file with CRLF line endings.
  - **Allow once** allows this call.
  - **Always allow** also saves the rule Claude Code suggests to the
    project's `.claude/settings.local.json`. The card names that rule, and
    offers Always allow only when the request has one.
  - **Deny** refuses the call and sends the note you typed to Claude.
    **Deny and stop** also ends Claude's turn.
- Has a message box that sends Markdown to Claude. A shadow along its top
  edge shows that it sits above the chat.
  - Drop files anywhere on the pane, or pick them with the paperclip
    (Cmd+O), to attach them. Each attachment shows as a thumbnail in the
    box. Hover it and click its × to remove it. A send adds the attached
    paths after the text, or on a new line when the text ends in a code
    block's closing fence.
  - A screenshot thumbnail dropped from the macOS temporary folder, such as
    the floating thumbnail after Cmd+Shift+4, is copied at the drop into
    `~/.config/herdr-app/mods/agent-chat-images`, because macOS deletes the
    original soon after. A copy is at most 50 MiB. It is deleted after 30
    days unused. A draft that still attaches it keeps it fresh, once a day
    while the pane stays open.
  - Three backticks typed at the start of a line open a code block at
    once: a framed box in a monospace font, with the cursor in it. The rest
    of that line moves into the block. A message that starts with `!` is
    a shell command, so no block opens in it. An empty line always follows
    a block, and a block opened at the very start of the box has no line
    above it.
  - Enter in a block adds a line. Enter outside a block sends the message
    as Markdown. A block opened in the box gets a fence longer than any
    run of backticks in its code. A block drawn from a fence keeps that
    fence, until its code holds a line that would close it. A fence typed
    as text above a block and left open is closed before the block.
  - A block's long lines scroll sideways instead of wrapping, so Down on
    its last line leaves it at once, and Up on its first line goes to the
    text above it. In the text around a block, a long line wraps, and Up
    and Down move one row at a time. They leave the text from its first or
    last row, or at once from its very start or end.
  - A saved draft, a message put back in the box, and pasted text show
    each complete fenced block as a code block. So does a complete fenced
    block typed out by hand, such as one with tilde fences, once its
    closing fence is typed. The Markdown stays exactly as it was: the
    language name, tilde fences, longer fences around shorter ones,
    indented fences, CRLF line endings and blank lines around a block all
    come back unchanged when the message is sent.
  - Some fences stay plain text: a fence with no end, a fence pair with no
    line between them, and a fence that starts on a list item's line. The
    list item's fence ends where the item ends, as in CommonMark: at its
    closing fence, or at the first line that is not blank and is indented
    less than the item's text. A tab counts to the next multiple of four
    columns. Enter inside the fence adds a line. The less-indented line
    that ends the fence is read again as a line of its own, so it can open
    a fence of its own, and Enter in plain text after it sends.
  - A fence that starts on a later line of a list item, indented under the
    item's text, shows as a code block once it is complete. Its closing
    fence must belong to the item: indented at least to the item's text,
    and before a less-indented line that starts a new item or a fence.
    While it has no such closing fence, it ends where the item ends, in
    the same way, and a later block is drawn.
  - A message that starts with `!` runs in a shell, so the box never draws
    a block in it. When the message comes to start with `!` while blocks
    are in the box, by typing, by Backspace, by paste or by a message put
    back, the box turns back into plain text with every fence shown. Then
    you see exactly what the shell runs. A send that comes before that
    change, by Enter, by **Send** or after the command list is read,
    sends nothing and turns the box into plain text itself. The next send
    goes to the shell.
  - A send made while the command list is still being read waits for the
    read to end. It sends only the text and attachments it was asked to
    send. If the box or its attachments differ when the read ends, it
    sends nothing and leaves the draft as it stands, and only a new Enter
    or **Send** sends.
  - Backspace in an empty code block removes the block and puts the
    cursor back in the text where the block was.
  - With a code block in the box, Up, Down and Backspace do their work on
    the first press after any cursor move, such as Cmd or Option with an
    arrow, Home or End, undo, redo, a paste, a click or a held key.
  - The box keeps an unsent draft and its attachments for each session.
    **Clear** (the ×, or Cmd+Shift+Backspace) empties both.
  - A message sent while Claude's own turn runs waits in the host's
    queue, and its row says so. It moves into the transcript once Claude
    takes it. Once Claude's turn ends, a message goes out at once, even
    while background agents or background commands still run. Queued
    messages go out then too, unless Stop paused the queue. The send
    button says **Queue** only while Claude's own turn runs, or while the
    session runs on a host that does not say whether its turn runs. When
    only background work runs, it says **Send**, and a message sent now
    says that it starts a new turn.
  - **Send now** on a queued row, or `s`, sends that message at once
    without stopping the turn. Claude Code takes it after its current
    step, as it does with a message typed in the terminal during a turn.
    The row then says it was sent now, and the other queued messages stay
    queued in their order. `s` acts on the selected row when it is queued,
    and on the next queued message when another kind of row is selected. Enter in an empty message
    box with no attachments sends the next queued message now too.
  - **Cancel** on a queued row, or `c`, takes the message back before
    Claude gets it, and the row says it was cancelled. `c` acts on the
    selected row when it is queued. With another row selected, it cancels
    the queued message only when exactly one is queued. If Claude has
    already taken the message, the chat says it was not cancelled.
  - A line that starts with `!` runs in a shell on the session's machine.
    Its output goes to Claude with your next message.
  - Typing `/` lists the commands the session's Claude Code reports. Before
    Claude Code has started, a session on this computer lists the commands
    found on disk, marked as not confirmed yet. A command the chat cannot
    run, such as `/plugin`, is marked **Terminal only**. `/exit` or `/quit`
    ends the session.
  - While Claude works and the box is empty, the send button turns into
    **Stop** (or `x`), which interrupts the turn. It does so while only
    background work runs, too. If Claude Code does not stop within 8 s,
    the host ends it, and the chat offers **Resume**.
  - A turn with no output from Claude Code for 90 s gets a notice. The turn
    goes on, because a long tool run can be quiet.
- Shows the session's model, effort and permission mode in the box's bottom
  row. Click one to pick another value. Bypass permissions and Don't ask ask
  you to confirm first.
- Shows the context used and the session cost beside them, once Claude Code
  reports them at the end of a turn. The cost is the `total_cost_usd` of
  Claude Code's last turn result.
- Has a session panel. The info button in the box's bottom row, or `p` in
  the chat, opens it over the chat, and the button, its ×, `p` or Esc
  closes it. Closing it gives the focus back to where it was. While it is
  open, Esc closes it first and does nothing else.
  - It shows the session's folder, git branch, model, permission mode and
    session id, as far as the pane knows them.
  - On a session on this computer, the folder is a link that shows it in
    Finder, on a click or Enter. A folder that is gone, is not a folder or
    does not open gives an error notice. On another machine, the folder
    shows as text.
  - A Git section shows the machine of a session on another machine, the
    branch's upstream with the commits ahead and behind it, and the
    branch's pull request: its number, state (open, closed or merged),
    title, author and comment count. The counts come from the host's last
    read, and the host never fetches.
  - The pull request's title is a link that opens the pull request in the
    browser, on a click or `o`. Only an `https://` link opens. A link that
    does not open gives an error notice.
  - Bidi override, embedding, isolate and mark characters are removed from
    every value the panel shows from the host: the folder, branch, model,
    mode, the Git values, the agents' names and steps, and the model names
    in Stats. A line or paragraph separator shows as a space, so no value
    can reorder or split the panel's text. The folder link still opens the
    folder's real path. The branch, model and mode below the box, the
    names in the model list, and the notice for a folder that will not
    open get the same cleanup, and a model pick still sends the model's
    real name.
  - An Agents section lists every sub-agent and background task of the
    session with its status, as the strip below the box shows it: running,
    failed, interrupted, or what it waits for. A finished agent shows only
    its green check, as in the strip. Unlike the strip, it keeps an ended
    agent listed.
  - A Stats section shows the tokens of each model over the whole session,
    the estimated cost, and the run time of the host's current run. The
    cost is the sum of the spend the strip shows for each agent, so it
    shows only once each model has a rate.
  - A host before 1.16.0 writes no machine, upstream or pull request, and a
    value the host leaves empty or cannot read is left out. A section with
    nothing to show is left out.
- Shows the git branch of the session's folder below the box, at the right
  end of the line that holds the agents summary. The host reads it at start
  and after each turn, on the session's machine.
- Stays at the bottom as new rows arrive. Scroll up to read, and it stops
  following until you come back to the end, press End or Shift+G, or click
  the **Latest** pill above the box.
- Shows the last 150 rows. **Show 150 earlier** at the top loads more.

## Chat status for other mods

Herdr gives a chat pane no status, and its agents list does not show a chat.
agent-chat publishes each chat's status as data instead, so another mod, such
as [`agent-inbox`](../agent-inbox), can read it. A mod imports only from its
own folder, so each reader keeps its own copy of this lookup.

- **Chat pane:** a pane whose `mod` is `agent-chat`.
- **Hosted map:** the shared value `agent-chat.hosted` maps each chat pane's
  id to `{ session, machine }`. `session` is the Claude Code session id, a
  lower-case UUID. Read any other value as no session.
- **Host terminal:** each session runs in a terminal with no pane, labeled
  `agent-chat.session=<session id>`. Use only a terminal whose `state` is
  `live`.
- **Status:** the host reports `idle`, `working` or `blocked` over OSC 7501,
  and Herdr shows it as the host terminal's `status`. `blocked` means Claude
  waits for you. `working` also holds after Claude's own turn ends, while
  background agents or background commands still run. The report format is in
  [docs/host-protocol.md](docs/host-protocol.md).
- **Done:** a chat is done when its host is `idle`, the host's `turn` is an
  integer above 0, and the host's `herdr.seen` label is not that turn as
  text. Any other `idle` chat is idle. Any status but `idle`, `working` or
  `blocked` means the chat has no status.
- **Seen:** the agent-chat block and the `agent-chat-pane` header set
  `herdr.seen=<turn>` on the host terminal while the chat pane has focus in
  the active window. A reader never sets it.

`mods/agent-chat/pair.js` holds agent-chat's own copy of the lookup, and
`mods/agent-chat-pane/pair.js` is the same file, byte for byte. A test
checks that the two agree.
A change to any line above changes the contract: change each reader's copy
with it. agent-inbox's tests check that its copy agrees with `pair.js`.

## Start a chat

A chat starts from a terminal, on this computer or on another machine, in a
project you pick (see "Start a chat in a project"), or in a new tab or space
of its own (see "Open a tab or space with a chat").
Use the header's Chat button on the terminal (see "The header switch"), or
focus the terminal and run **Continue in chat** from the command palette.
The palette's **Continue in chat** shows the sessions of the terminal's
folder with **New chat** first. The header's Chat goes straight to the
session that Claude Code runs in that terminal, and shows the same list only
when it cannot tell which session that is.

- **New chat** starts a new Claude Code session in the terminal's folder,
  on the terminal's machine.
- A session of the list continues that session in the chat.
- When the folder has no session yet, the new chat starts at once, with no
  list.

The chat installs the host on the machine when the host is missing or out
of date, starts the session, and then shows it. A step that fails shows its
reason in the chat. Type in the box at the bottom and press Enter. Until
Claude Code has started, the chat says so, and a message you send waits for
it.

When the host ends, an Ended bar takes the place of the box and says why.
**Resume** starts the session again on the same machine and in the same
folder, and the messages that never reached Claude go back in the box. If
Resume cannot start the session, the bar says why. For example, a switch of
the session to a terminal has not ended, or a terminal runs the session's
Claude Code. When Claude Code found no conversation for the session, the bar
offers **New chat** instead, which starts a new session in the same folder in
this chat's place. When New chat cannot start one, the bar says why too.

When a session runs an older host after an update, the chat restarts it on
the current host by itself, once nothing would be lost: no turn runs, no
question or permission waits, and no message waits to be sent.

When the link to a remote machine drops, the chat shows **Reconnecting**
and goes on where it stopped once the link is back. A chat shows
**Reconnecting** too when it fails to read or apply its host's log or
`state.json`. It skips what failed and reads again: a chat on this computer
on its next beat, two seconds later, and a remote chat after the same wait
as a dropped link. The line goes away after a read with no failure. A
session that ends still shows its end, even while the chat keeps failing.

A host whose heartbeat stops, such as just after the computer wakes from
sleep, does not end the chat while Herdr still shows the host's terminal
live. The chat shows **Reconnecting**, keeps reading, and goes on once the
heartbeat is back, for as long as that terminal stays live. The chat ends as
lost once the terminal is gone. To stop a host that stays stuck this way,
close the chat pane: the sweep for closed chat panes then ends the host,
unless Herdr still shows it as working or waiting on an answer. End such a
host with `hc kill`.

A read on this computer that gets no answer in 10 seconds counts as a failed
read, so one stuck read cannot stop the chat. Any other step that makes no
progress for 20 seconds is dropped the same way, so the chat goes on with
later updates. If that read or step answers later, the chat ignores the
answer. If a chat on this computer stops reading altogether, with no beat
and no read while the pane's timer runs for 30 seconds, the timer starts a
new reader that reads on from the last line the chat applied in full. Time
the timer does not run, such as while the Mac sleeps, does not count. A line
cut off halfway is applied again, and its row, refusal or stop then shows
once. A question already answered closes, a new question shows, and the
first good read takes **Reconnecting** away. The text in the message box,
the attached files, the scroll position and the picks in an open question
stay as they were. When the same line stops the reader three times, the chat
goes past it and says that one entry could not be shown. Before an answer's
card says that the host has not confirmed the answer, the chat reads the
host once more, for up to 50 seconds, so a new reader has time to read
first. Chats on another machine do not start a new reader. The chat applies each line, state and answer to its rows and cards
at once, and a timer of its own redraws the pane and wakes its waits every
25 milliseconds. The same timer starts a new chat, sends what Enter sends,
and ends the wait for an answer's confirmation. Every other wait runs on it
too, such as a switch to the terminal, Chat on a terminal, Back to terminal,
Continue in chat and the New chat launcher. So a step that Herdr refuses to
run never leaves a line half applied, an answer card hidden, a message unsent
with no note, or a switch half done. A switch goes on handing the session
over after its chat pane closes. When a read or step gets stuck or answers late, the chat starts a new
reader, a handler throws, the chat's beat stops for 10 seconds, or a question or approval card
gets no size from Herdr within a second of opening, the chat writes its last
few hundred read, beat and card events to
`~/.config/herdr-app/agent-chat/trace/<session id>.jsonl`. It goes on writing
there for a minute after each stall, then stops. A chat that reads with no
stall writes nothing there.

## Start a chat in a project

Run **New chat** from the command palette. A New chat tab opens in the space
you are in. Its pane holds a message box in the middle, with a project chip
and a Claude account chip under it.

1. Type the chat's first message. The message box has the keyboard when the
   pane opens.
2. Press Tab, or click the project chip, to show the project list. The chip
   is empty each time a New chat pane opens.
3. Type to filter the list. Use ↑ and ↓ to move, and Enter to pick. A click
   on a project picks it too. The keyboard then goes back to the message.
4. Optional: press Tab twice, or click the account chip, to pick another
   Claude account. The account list works as the project list does.
5. Press Enter to open the chat.

### Where the chat opens

- In a new tab of the project's open space. When no space is open for the
  project, or Herdr no longer shows its space, the chat opens in a new space
  for the project's folder, on the project's machine. The New chat tab then
  closes.
- When the project's space is the space the New chat tab is in, the chat
  takes the New chat pane's place in that tab. No extra tab is left.
  - When the chat cannot open there, the pane stays with its message, says
    why, and Enter can send again. When Herdr does not show the chat pane in
    time, the pane takes its start back, so a chat pane that shows later
    starts nothing.
- When the New chat tab closes, it closes its space too only when that space
  was made for it (+ with no active space). In any other space it closes only
  the tab. When it is the last tab there, a terminal tab opens first, so the
  space stays.
- The chat runs on the project's machine, under the account the chip shows.
- The message is the chat's first turn. It waits until the chat reaches its
  host, as a message you type into a starting chat does.
- The new chat's message box has the keyboard, so you can type the next
  message at once. This holds for every new chat: from New chat, New chat
  tab, the open request, Continue in chat, Chat in a terminal's header, and
  an Ended bar's New chat. A chat that resumes a session, a Chat switch onto
  the terminal's own Claude Code session, and a pane that opens again on its
  chat leave the keyboard where it is.

### The account chip

- It shows once a project is picked.
- It starts on the account a new chat in that project would use anyway: the
  `CLAUDE_CONFIG_DIR` that mise sets for the project's folder, else
  `CLAUDE_CONFIG_DIR`, else `~/.claude`. That account is marked as the
  project's default in the list.
- The list holds the accounts on the project's machine: that account,
  `CLAUDE_CONFIG_DIR`, `~/.claude` and each `~/.claude-*` folder that has a
  `projects` folder.
- Picking another project starts the account chip over on that project's
  account.
- When Herdr cannot list the accounts, the pane says so. The chat then starts
  under the account the project uses.

### Keys and limits

- Tab goes from the message to the project list, then to the account list,
  then back to the message. With no project picked, it skips the account
  list.
- Enter with no project shows the project list and opens nothing. Enter with
  an empty message opens nothing.
- Esc closes an open list. With no list open, Esc closes the New chat tab and
  opens nothing. Closing the tab does the same. The message stays, and shows
  again in the next New chat pane.
- When the chat cannot open, a notice says why. When this happens before the
  chat tab opens, the message goes back to the next New chat pane.
- Only Claude Code chats start here.

The list comes from the project-finder mod: every machine's projects, with
the projects that have an open space first. Each time a New chat pane opens,
it asks project-finder to search again, and the list updates while the pane
is open. When project-finder is not installed, has not shared a list yet, or
found no projects, the pane says so, and Enter opens nothing.

### For other mods

Another mod opens a New chat pane with the `draft` form of the `open`
request (see "Open a tab or space with a chat"):

```js
openOverlay({ mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1,
  props: { open: { draft: true } } });
```

- The pane opens in a new tab of the active space.
- With no active space, it opens in a new space for the home folder of this
  computer, and that space's terminal tab closes.
- The new tab takes focus.
- The palette entry opens the same pane with
  `tab.new { mod: "agent-chat", props: { draft: true } }`.
- The pane opens the chat with the `open` request below, with the message as
  its `prompt` and the account as its `account`.
- For a project in the pane's own space, the pane runs the `pane` form of
  that request itself, rather than through an overlay, so it hears whether
  the chat opened.

## Open a tab or space with a chat

The palette's **New chat tab** opens a new tab in the focused pane's space.
The tab's only pane is a new chat, the same as **New chat** from a terminal:

- The chat starts in the folder a new tab of that space starts in: the
  focused terminal's folder when that terminal is in the space, else the
  space's folder, else the home folder of the space's machine.
- It runs on the space's machine.
- It installs the host when the host is missing or out of date, and a step
  that fails shows its reason in the chat.

### For other mods

Another mod opens a chat tab or a chat space with the `open` request of the
`agent-chat` mod. Pass it as props to an `agent-chat` overlay:

```js
openOverlay({ mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1,
  props: { open: { space: "<space id>" } } });
openOverlay({ mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1,
  props: { open: { folder: "/path/to/project", machine: "<machine>" } } });
```

`open` takes one of four shapes:

| Arguments | What it opens |
| --- | --- |
| `space` | A new tab in that space, by its id as `spaces()` lists it. The tab's only pane is a new chat, in the folder and on the machine described above. |
| `folder`, and `machine` if you want | A new space for that folder, through `space.new`. A new chat tab heads it, and its first terminal tab closes. `folder` is an absolute path or a path under `~` on that machine. `machine` is a name from `hc machine ls`. Leave it out, or give `null` or `""`, for this computer. The chat runs on the machine Herdr lists for the new space. |
| `pane` | A new chat in a New chat pane's place, by its id as `panes()` lists it. Any other pane, such as a terminal or a chat, is refused. The chat opens beside the pane, in the folder and on the machine of the pane's space, and the pane then closes. When Herdr does not show the chat pane in time, the start is taken back and the pane stays. |
| `draft: true`, alone | A New chat pane (see "Start a chat in a project"), in a new tab of the active space, or in a new space for this computer's home folder when no space is active. |

- The `space`, `folder` and `pane` shapes take these too, if you want:
  - `prompt`: the text of the chat's first message. The new chat sends it as
    its first turn once it reaches its host. A `prompt` that is not text, or
    holds only white space, is refused.
  - `account`: the Claude account folder the chat runs under, as an absolute
    path on the chat's machine. The host runs Claude Code with that
    `CLAUDE_CONFIG_DIR`, over the one mise sets for the folder. A relative
    `account` is refused.

- The overlay does its work and closes itself. A window overlay that is 1
  pixel and has no frame shows nothing and leaves the keyboard where it is.
- An `agent-chat` overlay with neither `open` nor `continue` in its props
  closes itself and opens nothing.
- The new tab and the new space take focus, as `tab.new` and `space.new` do.
- When the request is malformed, the space is not listed, or a Herdr command
  fails, a notice says why, and the steps after it do not run. When this
  happens before the chat tab opens, a `prompt` goes back to the New chat
  pane's message, unless that message already holds text. A new space
  closes its terminal tab only when `spaces()` lists another tab in that
  space. Otherwise it keeps the terminal tab, and a notice says why.
- A Herdr mod command cannot carry arguments, which is why `open` travels as
  overlay props.

Another mod resumes an ended chat with the `resume` command of the
`agent-chat` mod. It runs the same Resume as the chat's Ended bar. Name the
chat in the `agent-chat.resume` shared key first, then run the command:

```js
const asked = shared("agent-chat.resume") ?? {};
setShared("agent-chat.resume", { ...asked, ["<pane id>"]: { session: "<session id>", at: Date.now() } });
run("agent-chat.resume");
```

- The key is the chat's pane id, as `panes()` lists it. `session` is the
  chat's session id, as the `agent-chat.hosted` shared key records it for
  that pane. `at` is the time of the request in milliseconds.
- Every chat copy receives the command. Only the chat in that pane, on that
  session, acts, and it removes its entry from the key. A chat ignores an
  entry that is 10 seconds old or older.
- While a switch or a terminal holds the session, or another host runs it,
  nothing starts, and the chat's Ended bar says why, as its own Resume does.
- While the chat's session still runs, or the session cannot be resumed,
  such as when Claude Code no longer has it, nothing starts, and a notice
  says why.
- When Herdr no longer lists the pane, no chat acts, and the entry expires.
- The command does not focus the chat.

## Continue a terminal session in a chat

1. Exit Claude Code in the terminal. Continue in chat refuses while Claude
   Code still runs there.
2. Focus the terminal, on this computer or on another machine, open the
   command palette and run **Continue in chat**.
3. A dialog lists the 20 newest sessions a person had in the terminal's
   folder on its machine, under **New chat**. Scheduled tasks and other
   automated runs, such as `-p` and SDK runs, are left out, but a session
   that ran in a chat stays in. Each row shows the session's title, the one
   Claude Code gave it or else its first prompt as plain text, and its age.
   Click a session to continue it, or **New chat** to start a new one. A
   session that already runs in a chat cannot be picked. When the folder
   has no session, the dialog starts a new chat at once.
4. A chat pane opens to the right of the terminal. It resumes the session
   in a new host, in that folder, on the terminal's machine, and shows the
   conversation from Claude Code's transcript. The terminal pane stays as
   it is.

## The block copy

A chat pane ends the hosts of closed chats. It does not mark a turn as
seen. Only the agent-chat block and the `agent-chat-pane` header mark a
focused chat's turn as seen. Without a chat pane or an `agent-chat-pane`
header in the layout, no copy is left to end the hosts. Without the block
or the header, no copy marks a turn as seen. So a layout places one more agent-chat copy as a hidden 0px block,
as Herdr's own `desktop-notifications` and `dock-badge` sit. The block
copy draws nothing and opens no chat. It runs:

- the sweep that ends a host no chat pane shows, and the extra hosts of
  one session, every 5 seconds,
- the `herdr.seen` label of the chat that has focus in the active window,
  every second,
- the Chat | Terminal switch and the chat status in the Glass header, for
  every pane, every 250 ms (see "Controls in the Glass header").

To add it, put this block in the `children` of the layout's root node:

```json
{ "id": "agent-chat", "type": "block", "content": { "mod": "agent-chat", "props": { "housekeeping": true } }, "size": { "px": 0 } }
```

The block works beside the `agent-chat-pane` header. Shared records keep
the two from ending one host twice, and both write the host's own turn as
seen. "The block copy" in
[docs/host-protocol.md](docs/host-protocol.md) holds the details.

## Controls in the Glass header

The Glass layout draws every pane header with its own `glass` mod, and other
mods publish controls to it. agent-chat publishes the same Chat | Terminal
switch that `agent-chat-pane` draws, and the status of each chat:

- A terminal pane gets a **Continue in chat** button (the chat icon).
- A chat pane that runs a session gets a **Continue in a terminal** button
  (the terminal icon). Ahead of it comes the chat's status: the spinner
  while Claude works, **Needs you** while it waits for you, and a dot when
  a turn ended while you were not looking. An idle chat shows no mark.

A click runs the same switch as the button in `agent-chat-pane`, as "The
header switch" below describes.

Two copies publish:

- Each chat pane publishes for its own pane.
- The block copy (see "The block copy") publishes for every pane. Only the
  block copy can publish for a terminal pane, so without the block, a
  terminal pane in Glass gets no **Continue in chat** button.

agent-chat publishes only while the layout's pane header is the `glass`
mod. In a layout whose header is `agent-chat-pane`, such as "mine", it
publishes nothing, so it causes no redraw there. Each click switches
once: the copies record each click they act on, and a switch already under
way for that terminal or that session, such as one that an
`agent-chat-pane` button started, refuses a second one.
"Header controls for Glass" in [docs/host-protocol.md](docs/host-protocol.md)
holds the details, the format comes from the Glass layout's README, and
that section names what is not measured yet.

## The header switch

The `agent-chat-pane` header draws as Herdr's `sheet-pane` header does: the
program's icon, its name, a Zoomed pill on a zoomed pane, the folder with its
git branch, and the agent's status. With `"program_background": true` on the
layout's header, it sits on the program's own background and picks a text
color that reads on it.

Two differences:

- On a narrow pane the name also shrinks to an ellipsis once the folder is
  gone, where `sheet-pane` keeps the name at full width.
- A chat pane shows its agent's status with the same marks as a terminal
  agent: the spinner while Claude works, **Needs you** while it waits for
  you, and the dot when a turn ended while you were not looking. Herdr gives
  a chat pane no status, so the header reads it from the chat's host
  terminal. The dot clears once the chat pane has focus in the active
  window: the header, and the agent-chat block when the layout has one,
  then set Herdr's `herdr.seen` label on the host terminal, so every Herdr
  window sees the turn as seen.

It gives each session a Chat | Terminal switch. The switch shows while the
pointer is on the header, beside the split, zoom and close buttons, and
offers only the side the pane does not show now.

- **Continue in a terminal** (the terminal icon) on a chat pane opens a
  terminal in the session's folder, on the session's machine, in the chat
  pane's place. It then stops the session's host, and once the host has
  ended the terminal runs `claude --resume` on the session in your login
  shell, under the `CLAUDE_CONFIG_DIR` the chat's host used, so the terminal
  keeps the chat's Claude account. A session with no message yet starts as a new Claude Code session under
  the same id instead. The
  chat pane closes once Claude Code runs in the terminal, or once the
  session's transcript or Claude Code's process record shows that the
  terminal took the session. Once the terminal shows, the switch never
  closes it and never brings the chat back by itself. When the host does
  not end within 30 seconds, or Claude Code does not show within 20
  seconds, the terminal stays, the chat pane still closes, and a notice
  says why. The terminal starts Claude Code only once the host's process
  has ended. Use it to go back to plain Claude Code at any time.
- **Continue in chat** (the chat icon) on a terminal pane puts a chat pane
  in the terminal's place at once. It types `/exit` into Claude Code, only
  while Claude Code is idle or done, and waits up to 30 seconds for it to
  exit. While Claude Code reports working or blocked, the pane says it
  waits for the turn to end, and types nothing. The wait has no time
  limit, because a question or permission prompt in the terminal can hold
  the turn until you answer it there. While the status is blocked, a chat
  that fills the tab gives up its zoom, so the terminal shows beside it and
  you can answer there. Once the status turns idle or done, the switch goes
  on by itself, and the chat takes the space back. **Back to terminal**, or
  closing the pane, calls the wait off, and nothing more is typed. A
  guarded `/exit` already on its way when you call the wait off can still
  reach the terminal, but the chat then starts nothing. Any other status is
  refused, and the pane names it.
  Before it types, it reads which session that Claude Code runs, from the
  record Claude Code keeps for its running process. The chat then resumes
  that session at once, with no list, in that session's folder, whether
  you started Claude Code yourself or **Continue in a terminal** did. A
  session with no message yet starts as a new chat under the same session.
  Only when the session cannot be known, as when Claude Code no longer runs
  in the terminal, the chat pane lists the sessions of the terminal's
  folder under **New chat**, as the palette's **Continue in chat** does, and
  starts the one you pick. A terminal that **Continue in a terminal**
  opened still names its session after its Claude Code has exited, and the
chat then finds the session's transcript in whichever Claude account folder
holds it, so the chat's host copies it into its own account. When the
  folder has no session, a new chat starts at once. The chat lists the
  sessions as soon as `/exit` is typed, so the switch stays fast. When
  that early list still shows the old Claude Code process holding the
  session, the chat lists again once Claude Code has exited, and resumes
  the session in its own pane as soon as no process holds it. When a
  process still holds it after 5 seconds, the chat starts nothing and says
  so. End that Claude Code, then switch again. Once the chat is
  attached, the terminal is ended when it holds only an idle shell: a bare
  login or interactive shell at its prompt, with no child process, no other
  process on its terminal and no Herdr sub-agent. A terminal that still runs
  a program, a script, a child process, a process left in the background or
  a sub-agent, or whose state cannot be read, is put away and keeps running.
- When you end Claude Code in a terminal, by `/exit` or any other way, the
  terminal stays in its pane at its shell prompt. No chat comes back by
  itself, however long the shell stays open. **Continue in chat** is the way
  back to the chat.
- When a step fails, the pane says why. A failed **Continue in chat** offers
  **Back to terminal**, and so does the session list in the pane. So does
  a chat that ends before it attaches. Before **Back to terminal** starts Claude Code, it
  checks that no live process holds the session. When one does, or the
  check cannot be read, it starts nothing, says why, and puts your
  terminal back. When the check cannot be read, the notice gives the
  `claude --resume` command with the session id, to run in the terminal
  yourself once no other Claude Code runs the session. When your terminal has closed and the pane does not know
  the session, or another chat pane runs it now, no way back can work, so
  the pane offers no **Back to terminal** and asks you to close it. When the
  chat had already ended Claude Code in the terminal and knows its session,
  **Back to terminal** starts Claude Code on that session in a new
  terminal in the pane's place, ends or puts away your terminal by the
  same idle-shell rule, and types nothing
  into it. When that new terminal fails, it closes the new terminal, shows a
  notice, and puts your terminal back. When it cannot confirm Claude Code
  in the new terminal within 20 seconds, it leaves that terminal open
  beside yours and shows a notice instead, because Claude Code may run
  there. Once it has confirmed Claude Code there, it never closes that
  terminal, also when you close the chat pane while it starts. When Herdr can neither close nor
  kill the new terminal, the notice names it, and it stays open, also when
  you close the pane while it starts. When another chat pane runs that
  session, as after a second Chat on the terminal, it starts nothing and
  puts your terminal back. Otherwise it puts the terminal back
  as it was. A failed **Continue in
  a terminal** brings the chat pane back. Only one process runs a session
  at a time, so neither direction starts Claude Code before the other side
  has ended.

The header runs the wait for a new chat pane and the redraw after a palette
command from a timer of its own, every 25 milliseconds, as the chat does.
So a step Herdr refuses to run never stops the header's palette commands,
and never leaves **Continue in chat** unable to start again.
`mods/agent-chat-pane/pump.js` is the same file as
`mods/agent-chat/pump.js`, byte for byte. A test checks that the two agree.

### Keys in the chat

| Key | What it does |
| --- | --- |
| `j` or Down | Next row |
| `k` or Up | Previous row |
| Page Down, Page Up | 10 rows down or up |
| `g` or Home | First row shown |
| Shift+`G` or End | Latest row |
| `]` | Next turn |
| `[` | Start of this turn, or the previous turn |
| Enter or Space | Open or close the row |
| `l` or Right | Open the row, or go to its first inner row when it is open |
| `h` or Left | Close the row, or go to the row it sits in |
| `m` | Show all of a long open row |
| `v` | Switch an open call between the readable view and JSON |
| `x` | Stop Claude's turn |
| `s` | Send the selected queued message now, or the next queued one |
| `c` | Cancel the selected queued message, or the only queued one |
| `a` or Tab | Go to the question or approval card |
| `i` | Go to the message box |
| `p` | Open the session panel |

### Keys in the session panel

| Key | What it does |
| --- | --- |
| Enter or Space | Open the session's folder |
| `o` | Open the pull request |
| Esc or `p` | Close the panel |

### Keys in the full image view

| Key | What it does |
| --- | --- |
| `z` or Space | Full size, or fit again |
| Arrow keys | Scroll a full-size image |
| Esc | Close the view |

### Keys on a question card

| Key | What it does |
| --- | --- |
| `j` or Down | Next option or button |
| `k` or Up | Previous option or button |
| Home, End | First option, last button |
| Space | Pick the option, or press the button |
| Enter | The same as Space. On a single-choice question, it also goes to the next question |
| Left, Right | Previous or next question |
| Esc or Tab | Back to the chat |

On the row to type your own answer, Space or Enter starts typing. While you
type, Enter keeps the text and goes to the next question, and Esc keeps the
text and stops typing.

### Keys on an approval card

| Key | What it does |
| --- | --- |
| `j` or Down | Next button or row |
| `k` or Up | Previous button or row |
| Home, End | Allow once, Deny and stop |
| Space or Enter | Press the button |
| Esc or Tab | Back to the chat |

On the note row, Space or Enter starts typing. While you type, Enter keeps
the note and moves to **Deny**, which sends it, and Esc keeps the note and
stops typing.

### Keys in the message box

| Key | What it does |
| --- | --- |
| Enter | Send, or a new line in a code block |
| `/` at the start | List the commands |
| Up, Down, Ctrl+P, Ctrl+N | Move through the command list, showing the highlighted command in the box |
| Tab, or Enter on part of a name | Put the picked command in the box |
| Esc with the command list open | Close the list and put back what you typed |
| Shift+Enter | New line |
| Enter inside an open fence typed as text | New line |
| Three backticks at the start of a line | Open a code block |
| Down on a code block's last line | Go to the line below the block |
| Up on a code block's first line | Go to the text above the block, if there is any |
| Up on the first row below a code block | Go back into the block |
| Down on the last row above a code block | Go into the block |
| Backspace in an empty code block | Remove the block |
| Cmd+Shift+Backspace | Clear the box |
| Cmd+O | Pick files to attach |
| Option+Tab | Move to the attachments |
| Esc | Leave the box |

### Keys on the attachments

| Key | What it does |
| --- | --- |
| Left, Right, `h`, `l` | Pick the previous or next attachment |
| Backspace or Delete | Remove the picked attachment |
| Esc or Shift+Tab | Back to typing |

## Install

1. Clone the repo:

   ```sh
   git clone https://github.com/mike-bronner/herdr-extensions.git
   ```

2. Copy both mods. Keep the folder names, because the mods find each other
   by them.

   ```sh
   cp -R herdr-extensions/agent-chat/mods/agent-chat ~/.config/herdr-app/mods/agent-chat
   cp -R herdr-extensions/agent-chat/mods/agent-chat-pane ~/.config/herdr-app/mods/agent-chat-pane
   ```

3. Check them:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/agent-chat
   herdr-app check ~/.config/herdr-app/mods/agent-chat-pane
   ```

4. In your layout, point the pane header at the copy. Change
   `"header": { "content": { "mod": "sheet-pane" } ... }` to
   `"mod": "agent-chat-pane"`. A shipped layout is read-only, so clone it
   first with `layout.clone`. Without this step, the header has no Chat |
   Terminal switch and the palette has no **Continue in chat** or **New chat
   tab**, so only another mod's `open` request can open a chat.

5. In your layout, add the agent-chat block (see "The block copy"), so the
   hosts of closed chats end and a focused chat's turn is marked as seen
   also when no chat pane or `agent-chat-pane` header is left.

You can also give your Herdr agent the address
https://github.com/mike-bronner/herdr-extensions/tree/main/agent-chat and
ask it to install the mods.

The host needs no step of its own. The first chat on a machine installs it
into `~/.config/herdr-app/agent-chat/host/<version>` there, with `npm ci`,
and a chat installs it again when its version changes.

## Update

Every commit to `main` ships. The mods never update by themselves. Pull the
clone, then replace both folders:

```sh
git -C herdr-extensions pull
rm -rf ~/.config/herdr-app/mods/agent-chat ~/.config/herdr-app/mods/agent-chat-pane
cp -R herdr-extensions/agent-chat/mods/agent-chat ~/.config/herdr-app/mods/agent-chat
cp -R herdr-extensions/agent-chat/mods/agent-chat-pane ~/.config/herdr-app/mods/agent-chat-pane
herdr-app check ~/.config/herdr-app/mods/agent-chat
herdr-app check ~/.config/herdr-app/mods/agent-chat-pane
```

## Remove

1. End each chat's session with `/exit`, then close every chat pane.
2. Point your layout's pane header back at `"mod": "sheet-pane"`.
3. Delete the mods, the image folder and the hosts, on each machine that ran
   a session:

   ```sh
   rm -rf ~/.config/herdr-app/mods/agent-chat ~/.config/herdr-app/mods/agent-chat-pane
   rm -rf ~/.config/herdr-app/mods/agent-chat-images
   rm -rf ~/.config/herdr-app/agent-chat
   ```

## Requirements

- Herdr.app with herdr-core (`hc`).
- On each machine that runs a session: Node.js 18.14 or later, with `npm`,
  and Claude Code's `claude` on the `PATH`. The host was measured against
  Claude Code 2.1.332.

## Limits

- The file picker browses this Mac only.
- The command list holds Claude Code's own commands as the mod knows them.
  A command added in a newer Claude Code does not show until the session
  reports it, but typing it still sends it.
- The box keeps each session's draft and attachments in Herdr's local
  storage, which is an unencrypted file.
- A new thumbnail can take several seconds to draw. It shows "Loading"
  until then.
- An SVG file named in a reply can pass the pane's checks and still make
  the pane slow while it draws, through a filter or marker that a style
  block applies to many elements.
- A chat's status in its header is not checked for a session on another
  machine. Herdr may not list that machine's host terminal to mods, and then
  the chat shows no status there.

## How it works

A chat pane starts its host with `hc run`, on the session's machine. The
host runs Claude Code through the Agent SDK and keeps its session in
`~/.config/herdr-app/agent-chat/hosts/<session id>/`: a log of every
message, a `state.json` with the session's state and open requests, and an
`in/` folder for the commands the pane writes, such as a message, an answer
or a stop. The pane reads the log as it grows, locally with a folder watch
and remotely through `host.mjs tail`, which it runs on that machine. The folder holds each
tool call's full input, so it is readable by your user only.
[docs/host-protocol.md](docs/host-protocol.md) is that contract.

A chat on this computer also gets each line, `state.json` and live text
pushed over a WebSocket, so a reply shows without waiting on the folder
watch. The host listens on `127.0.0.1` only, and serves a link only after
its client sends the token that the host writes in `state.json`. The files
stay the record: on a missed frame, a dropped link or a link that cannot
open, the chat reads the files, and the watch and the beat run as before.
A remote chat never uses the link and long-polls `host.mjs tail`.

Every pairing of host and mod versions keeps a working chat. A host before
1.18.0 names no link, and the chat follows it through its files. A mod
from before the push ignores the link and follows a newer host the same
way. When Herdr loads a newer build of the mod, the new build closes the
links that the older build left open.

## Tests

The tests stub Herdr's modules, so they need Node.js but not Herdr. The host
tests run `mods/agent-chat/host/host.mjs` against a fake `claude` that
replays the recorded sessions in `test/fixtures/stream/`, so they need the
host's SDK installed first.

```sh
(cd mods/agent-chat/host && npm ci --omit=optional --ignore-scripts --no-audit --no-fund)
npm test
```

## License

- MIT, copyright 2026 Mike Bronner. See [`LICENSE`](../LICENSE).
- The Lucide icons keep their own license in
  `mods/agent-chat/LICENSE-Lucide.txt` and
  `mods/agent-chat-pane/LICENSE-Lucide.txt`.
