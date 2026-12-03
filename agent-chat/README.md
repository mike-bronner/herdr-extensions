# agent-chat

A mod for [Herdr.app](https://herdr.dev), with a Claude Code plugin. It shows
the Claude Code session in a terminal as a chat panel beside that terminal.

This folder has three parts:

- `mods/agent-chat`: the Herdr mod, the chat panel. Its `host` folder holds
  the host, which runs Claude Code through the Agent SDK. **Agent chat** in
  the command palette installs the host and starts a session with it.
  [docs/host-protocol.md](docs/host-protocol.md) is its contract.
- `mods/agent-chat-pane`: a copy of Herdr's pane header with a Terminal |
  Chat switch, which moves a session between a chat pane and Claude Code in
  a terminal, and the palette's **Continue in chat**. `keys.json` binds its
  key.
- `plugin`: the Claude Code plugin `herdr-agent-chat`. Its hooks hand each
  question, each permission prompt, each turn's final message and each
  session's transcript location to the mod.

## What it does

- Makes a terminal and its chat panel one view. In the pane header, the
  chat icon (**Show chat**) on the terminal and the terminal icon
  (**Show terminal**) on the chat show the other pane of the pair full size
  and hide this one. Cmd+Shift+J switches to the other one, with or
  without the pointer on the header.
  - Each pane of the pair shows only the icon for the other pane.
  - The hidden terminal keeps running. The panel still reads it and answers
    its questions and permission prompts.
  - The shown pane gets the keyboard.
  - On the chat pane, the header shows the terminal's name, folder and
    status, and the down-arrow icon (**Jump to latest**). The panel has no
    header row of its own.
  - The switch, **Jump to latest**, and split, zoom and close show only
    while the pointer is on the header. They appear at the right edge of
    the header, always in the same place. Hidden, they take no space and
    no click.
  - The status mark (**Needs you**, the spinner or the done dot) rests at
    the right edge of the header. When the controls appear, it slides left
    to make room for them, and it slides back when they hide.
  - On a narrow pane the folder gives way first, then the name, so the
    controls and the status mark stay whole.
  - Other panes keep the header Herdr's own pane header draws, apart from
    the sliding status mark.
- Shows your prompts and Claude's replies in full, rendered as Markdown.
  - Your prompts have a background of their own. Claude's replies and its
    errors have a muted background, and the newest reply is brighter.
    Folded rows, question rows and cards have no reply background.
  - The chat is about 80 characters wide at most, centered in a wide panel.
  - A prompt never shows the tags Claude Code adds to it. A message sent
    from the box shows exactly as you typed it, also after a restart, for
    the newest 200 for each terminal. Text you paste into the terminal shows
    as plain text, as Claude Code shows it: its line breaks, leading spaces
    and blank lines stay, and Markdown marks in it show as typed. A paste
    inside a code fence you typed yourself stays in that fence. A shell
    command shows as `! command`, and a slash command shows as
    `/name args`. Each one holds what it printed, its output and its error
    output, as plain text without terminal colors. Long output shows its
    first lines, and **Show all**, or `m`, shows the rest. A command that
    printed nothing says **No output**. Output with no command before it
    shows in a folded row. A scheduled task shows its name on the summary
    line. Blocks that Claude Code adds for Claude alone, such as system
    reminders, do not show at the start or the end of a prompt.
  - A message you send while Claude works, from the box or the terminal,
    waits in Claude Code's queue. The chat shows it at the end at once,
    marked **Queued**. When Claude takes it, during the turn or after it, it
    moves into place as a prompt, and a selection on it stays on it.
  - **Send now** on a queued row, or `s`, presses ctrl+enter in the
    terminal, as Claude Code's own queue offers. It sends every queued
    message, not only that one, and a tool running in the foreground moves
    to the background. It sends nothing while a card is open, while Claude
    waits on you, or once Claude has taken the messages, and says why.
  - Queued rows hide while Herdr shows Claude idle or no Claude runs in the
    terminal, because Claude Code then holds no queue. A message left
    queued when Claude Code was killed clears at your next prompt.
- Shows images as small thumbnails. A click on one shows the whole image
  over the whole panel, the message box included, scaled to fit. The ×
  button or Esc closes it. While it is open, the keys go to it and not to
  the chat.
  - When the panel scales an image down, a click on it or `z` shows it at
    its full size, and the wheel, the trackpad or the arrow keys scroll it.
    Another click or `z` fits it again. The line above the image says so.
  - An image that already fits the panel has no zoom.
  - An image you paste or drop into a prompt shows in that prompt's row.
  - An image you attach in the box shows as a thumbnail in the prompt row
    of the message you sent, and its path no longer shows in the text. Any
    other attached file shows as a chip with the file icon and its name, as
    in the box. Only paths the box attached count. A path you type at the
    end of a message stays text. The panel checks once that each file still
    exists, and a missing file stays as its path text.
  - An image in a tool result or a sub-agent's step shows when you open its
    row.
  - A Markdown image on a line of its own shows when it points at a PNG,
    JPEG, GIF, WebP or SVG file on this computer. The path can be absolute,
    `~/`, `file://`, or relative to the folder the session worked in.
  - The panel never loads an image from the network. A remote image, an
    inline one and a missing file show as their Markdown text.
  - An image file is shown where it lies, through a symbolic link in
    `~/.config/herdr-app/mods/agent-chat-images`. A pasted image, and an
    image in a tool's output, is drawn from the transcript through a small
    SVG file there that holds its data. The only other copy is a dropped
    screenshot thumbnail, as the attachments below say.
  - A path in a reply can name any file on this computer, so the panel checks
    those files. It refuses one that declares more than 16384 pixels on a
    side or 40 million pixels in all, and an SVG that refers to anything
    outside itself or chains more than 12 references inside itself. Those
    show as their Markdown text. Pasted images and tool images show as
    Claude Code took them, with no check, drawn at most 4096 pixels on the
    longer side.
  - The newest 48 images in the shown rows get thumbnails. Older ones show
    as `[image]`.
  - It deletes links and files there that were unused for 30 days.
- Folds thinking, tool calls and sub-agents into one line each, with a Lucide
  icon, a spinner while they run, and their status. Open a line to see its
  detail. A sub-agent opens to its own steps.
  - Routine hooks show no row: a hook that succeeds with exit code 0, a
    hook that only adds context for Claude, such as on each prompt, and a
    permission hook that allows the call. A hook that fails, blocks, exits
    with another code, denies a call or shows a message to you still shows
    its row and its output, also when it ran for a tool call.
  - An open call shows its input and its result in readable form:
    - Bash shows its description, the command and the output.
    - Read, Write and Edit show the file, with the content or the change as
      `-` and `+` lines.
    - Grep and Glob show the pattern, the path and the matches.
    - A sub-agent shows its type, description, prompt and result.
    - Any other tool, MCP tools included, shows its input as names and
      values. A result that is JSON shows the same way.
  - **JSON** under an open call or hook, or `v`, shows its input and result
    as JSON in a code block. **Readable view**, or `v` again, goes back. Each
    row keeps its pick while the panel is open.
  - An open row shows its first 40 lines or 4000 characters. A long input
    still leaves room for the first 10 lines of the result. **Show all**, or
    `m`, shows the rest.
- Lists the agents below the message box: name, what it does, status,
  tokens and run time. A finished agent stays for 1 minute, and a failed one
  for 5 minutes.
  - Claude itself comes first, as **Claude**, while Herdr shows it working or
    waiting on you. It shows its current step and the time since your
    prompt, or since Claude last woke if that is later. Claude wakes at the
    first entry after a stop, such as an agent's hand-back, and when you
    answer its question. After the turn it shows your prompt and **done**.
    - While Claude waits on you, it shows no spinner. It shows a `?`, its
      step, and **asking a question**, **waiting for approval** or
      **waiting for you**, and the count says **waiting**, not
      **running**. Claude waits while the panel shows a question or
      approval card, while Herdr shows it blocked, and while the latest
      turn has an open question and Herdr shows it working or blocked. An
      open card wins over Herdr's working, because Herdr can read a
      waiting dialog as working.
    - Claude shows the spinner only while Herdr shows it working and none
      of those holds. While Herdr shows it idle or done, with no open card,
      it shows **done**.
    - The step is the call that runs now, such as `Bash: run the tests`,
      else the open question. While nothing runs, the last call or question
      stays the step until the next one starts, but not past the turn's
      newest stop. A sub-agent's calls, a background agent's launch and
      incoming messages are never the step.
  - Its sub-agents follow.
    - A background agent runs until the notification for its latest run.
      A SendMessage that resumes it starts a new run, so a late notification
      from an earlier run does not end it. A notification read before its
      agent's launch, as for a nested agent's on a first read, ends the
      agent once the launch is read.
    - A file read that does not answer in 15 seconds is given up for that
      change, so one stuck read does not stop the list. Later changes wait
      on the same read rather than start another. After four tries, the
      next change starts a new read from the same place.
    - An agent known only from its own steps, with no meta file and no
      launch read yet, is left out of the list until one of them is read.
    - While a read failed or threw, or the sub-agent folder could not be
      listed, every later change reads what was missed, even a change to
      the main transcript alone. A file whose read fails four times waits
      for a change that names it, and is not noted again until it reads. A line that cannot be handled costs only
      that line.
    - While the window shows, the panel also lists the sub-agent folder
      about once a minute and reads each file it has not read yet.
- Shows each `AskUserQuestion` call as a card, with every option, its
  description and its preview, single or multiple choice, and a row to type
  your own answer.
  - A call with several questions shows them as the terminal dialog does:
    one question at a time, under a row of tabs that names each question's
    header and ends in **Submit**. A tab shows ☒ once its question has an
    answer. The left and right arrows, or a click on a tab, move between
    tabs. A single-select pick moves on to the next tab, and **Next** does
    so for a multi-select question.
  - The **Submit** tab lists each question with its answer. **Submit
    answers** types every answer into the terminal dialog in one run, and
    **Cancel** cancels the call.
  - **Send answer** does the same for a card with one question. The dialog
    always shows, so you can also answer there.
  - **Cancel question** presses Esc in the dialog.
  - **Answer in terminal** moves the focus to the terminal.
  - The card checks the dialog before each key. When the dialog differs from
    the card, or you touched it, the card stops and says why. A stopped card
    hides its Send and Cancel buttons, and an approval card also hides its
    options, so the keys move only between the controls it still shows.
  - A typing run that has not ended after 90 seconds stops, types no more
    keys, and says that the typing did not finish in time.
  - The card goes as soon as its question file goes or the transcript holds
    Claude's answer, even while its typing run is still going. The message
    box then sends again.
  - Before it submits a multi-select answer, the card checks the dialog's
    review against the answer as Claude Code writes it. Claude Code puts
    each pick, and your own text, in quotes when it holds a comma and a
    space or a quote, such as the quotes around an attached path.
  - When a question has no answer yet, **Send answer** and **Submit
    answers** send nothing, and the card says which question needs one.
  - A press on a card that the panel no longer holds sends nothing, and the
    note under the message box says so.
  - The panel notes each press of **Send answer** or **Submit answers**, and
    how it ended, in `~/.config/herdr-app/agent-chat/notes/<terminal>.json`.
    It also notes which agents its agents list shows as running, each time
    that set changes, with the session file the pane follows.
    It also notes each transcript, meta or sub-agent read that fails,
    with the file. A missing file is not noted.
  - Once answered, the question stays in the chat as a short row: how it
    ended, then one line per question with its header and the chosen
    answers.
    - Your own text shows in quotes, and a note you added on the next line.
      A path at the end of your text shows as an attached file, by name,
      when that file exists.
    - A question with no answer reads **No answer**. A cancelled call reads
      **Cancelled**, or **Cancelled to clarify**. A call a hook refused
      reads **Not shown**.
    - Open the row for each full question, every option with its
      description, ✓ on the chosen ones, the preview you picked, full paths,
      and the reason a call was cancelled or refused.
- Shows each permission prompt as an approval card, for Claude and for its
  sub-agents. The card shows once the prompt shows in the terminal.
  - The card reads the options from the terminal prompt, so it shows the same
    options with the same labels.
  - An option that saves a permission rule or switches the permission mode
    carries a warning.
  - Picking an option types its number into the terminal prompt. The rows
    under Yes and No let you add a note to Claude, as Tab does in the
    terminal.
  - The prompt always shows in the terminal, so you can also answer there.
    The card goes when the prompt is answered or rejected in either place.
  - The card checks the prompt before each key, as a question card does.
- Alerts you to a new card when Herdr does not already show the agent as
  waiting. It plays the blocked sound, and shows a "Claude is asking" banner
  when the Herdr window is not in front. A click on the banner brings you to
  the chat panel.
- Has a message box that sends Markdown to Claude.
  - The controls sit inside the box as icons, each with a tooltip that
    names its action and key: a paperclip to pick files (Cmd+O), an × to
    clear, and the send button at the end. Option+Tab moves to the
    attachments.
  - Drop files anywhere on the panel, or pick them with the paperclip, to
    attach them. The attachments show inside the box, above the text.
    - A drop or a pick attaches to the message box, also while a question
      or approval card is open. To attach a file to a question's own
      answer, drop it on the card's row to type your own answer.
    - Each attachment shows as a thumbnail: a picture for an image, and an
      icon and the name for any other file. Hover it and click its × to
      remove it.
    - A send adds the attached paths after the text, quoted where needed.
      Claude Code reads them as attached files.
    - A file dropped from the `TemporaryItems` folder of the macOS
      temporary root (`/var/folders/…/T/TemporaryItems`), such as the
      floating thumbnail after Cmd+Shift+4, is copied at the drop into
      `~/.config/herdr-app/mods/agent-chat-images`, and the copy is
      attached. macOS deletes the original soon after the drag, so without
      the copy neither the thumbnail nor Claude Code could read it. The
      panel checks the file's size with `stat` first, then reads the file
      itself, and tries `cp` if that read is refused. A copy is at most
      50 MiB. Like the other files there, it is deleted after 30 days
      unused. Use means a second drop of the same screenshot, or a panel
      whose draft or open card attaches the copy, which refreshes it when
      the panel opens and once a day while it stays open. Any other
      dropped file is attached where it lies, with no copy.
    - If the panel cannot read such a file, it attaches nothing, and the
      note under the box says why. Let the thumbnail save to the Desktop
      first, then drop the saved file.
  - Keeps an unsent draft for each terminal, with its attachments. **Clear**
    (the ×, or Cmd+Shift+Backspace) empties the box, its attachments and
    the kept draft. The × shows only while the box holds text or an
    attachment.
  - The send button shows an up arrow for **Send**, or a clock for
    **Queue** while Claude works. A message sent while Claude works waits
    in Claude Code's queue.
  - While Claude works and the box is empty, the button shows a square for
    **Stop**, and a spinner while it stops or sends. Stop presses Esc in
    the terminal, which interrupts the turn. It first checks that Claude
    works and that no question or permission prompt is open, and says why
    when it presses nothing.
  - Sends nothing while a card is open or Claude waits on you in the
    terminal, and says why. Your text stays in the box.
  - Runs commands as the terminal does. A line that starts with `/` runs
    that slash command, and a line that starts with `!` runs in Claude
    Code's shell mode.
    - Typing `/` at the start of the box lists the commands this session
      can run, each with its description: Claude Code's own commands, the
      skills and commands in `~/.claude` and in the project's `.claude`
      folder, and the skills and commands of enabled plugins, named
      `plugin:name`. The list narrows as you type.
    - Up and Down, or Ctrl+P and Ctrl+N, move through the list, and the box
      shows the highlighted command as you move. The list stays narrowed to
      what you typed. Tab, Enter or a click puts the command in the box.
      Enter on a whole command name sends it, so Enter after a move sends
      the highlighted command. Esc closes the list and puts back what you
      typed.
    - A command that opens a menu, such as `/model`, `/config` or
      `/plugin` with no argument, opens it in the terminal. The chat says
      so, and **Show terminal** switches to the terminal view to answer it.
- Stays at the bottom as new rows arrive. Scroll up to read, and it stops
  following until you come back to the end. **Jump to latest** in the pane
  header jumps there.
- Shows the last 150 rows. **Show 150 earlier** at the top loads more. With
  fewer rows left, the button names how many it loads.

## Install

The mod and the plugin are needed. The pane header is needed for the switch
and **Jump to latest**. Install them from this repo.

### The mod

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
   `"header": { "content": { "mod": "pane" } ... }` to
   `"mod": "agent-chat-pane"`. A shipped layout is read-only, so clone it
   first with `layout.clone`.
5. Merge `agent-chat/keys.json` into `~/.config/herdr-app/keys.json`. It binds
   Cmd+Shift+J in the `global` section. Pick another key if you use that one.

You can also give your Herdr agent
the address https://github.com/mike-bronner/herdr-extensions/tree/main/agent-chat
and ask it to install the mod.

### The plugin

```sh
claude plugin marketplace add mike-bronner/herdr-extensions
claude plugin install herdr-agent-chat@herdr-extensions
```

Restart each Claude Code session that runs in Herdr. A session loads the
hooks only when it starts.

## Use

1. Focus a pane in a space, on this computer or on another machine.
2. Open the command palette and run **Agent chat**.
3. A chat pane opens to the right of the focused pane. It installs the host
   on the space's machine when the host is missing or out of date, starts a
   new Claude Code session in the space's folder, and then shows the
   session's rows. A step that fails shows its reason in the chat.
4. Type in the box at the bottom and press Enter. The message shows at once,
   and its row says whether it waits in the queue, was sent, or was refused.
   A line that starts with `!` runs in a shell on the session's machine, and
   its output goes to Claude with your next message.
   Until Claude Code has started, the chat says so and names the
   SessionStart hooks it waits for, and a message you send waits for it.
   Typing `/` lists the commands the
   session's Claude Code reports, once it has started. Before that, a
   session on this computer lists the commands found on disk, marked as
   not confirmed yet. A command the chat cannot run, such as `/plugin`, is
   marked **Terminal only**, and picking or sending it shows a notice to
   run it in Claude Code in a terminal. `/exit` or `/quit` ends the
   session, and the chat then shows the Ended bar.
5. When Claude asks a question, it shows as a card above the box, with the
   same options, multi-select and own answer as a terminal pane's card. A
   sub-agent's question names that agent. **Send answer** or **Submit
   answers** sends the answer to the host, and **Cancel question** denies
   the question. The card closes when the host takes an answer. When
   another chat pane answered first, Claude withdrew the question, or the
   host ended, the card closes and the chat says why. The box keeps
   working while a card is open, and a drop or a pick attaches to the box,
   never to the card.
6. When Claude asks to use a tool, an approval card shows above the box. It
   names the tool, and the agent when a sub-agent asks, and shows the input
   in short form: the Bash command, the file path, and an edit's removed and
   added lines, then every other input field, such as a sandbox bypass.
   **Allow once** allows this call. **Always allow** also saves
   the rule Claude Code suggests to the project's
   `.claude/settings.local.json`, so Claude Code does not ask again. The
   card names that rule, and offers Always allow only when the request has
   one. **Deny** refuses the call and sends the optional note you typed to
   Claude, and **Deny and stop** also ends Claude's turn. The card closes as
   a question card does, and the box keeps working while it is open.
7. While Claude works and the box holds no text and no file, **Stop** (or
   `x`) asks the host to interrupt the turn. The chat says when the turn
   stopped, and how many sent messages Claude Code keeps for its next turn.
   A sent message Claude Code drops goes back to the queue, paused until
   your next message.
8. Above the box, three buttons show the session's model, permission mode
   and effort. Click one to pick another value: a model from the list the
   session's Claude Code reports, one of the six permission modes, or
   Claude Code's default effort or a level the current model lists. Before
   the first turn names the model, the effort list offers the levels that
   every model lists. Bypass permissions and Don't ask each ask you to
   confirm before the pick goes out, and Cancel sends nothing. The button
   shows the host's value, so a pick shows only once the host applied it,
   and every chat pane on the session shows the same value. When the host
   or Claude Code refuses a pick, the chat says why. Until Claude Code has
   started, the buttons are off and the row says so.
9. When the host ends, an Ended bar takes the place of the box. It says
   why the host ended, and nothing more can be sent. **Resume** starts the
   session again on the same machine and in the same folder. The chat
   then shows the conversation again from Claude Code's transcript, and the
   messages that never reached Claude go back in the box. When the session
   ran an older host, the chat says so and offers no Resume. When Claude
   Code found no conversation for the session, the bar offers no Resume
   either, because a resume would fail the same way. The bar then lists
   the messages that never reached Claude, with their files, so you can
   copy them out. They are not sent. In place of Resume, that bar offers
   **New chat**. It starts a new session in the same folder and on the
   same machine, and the new chat takes this chat's place. The messages
   that never reached Claude, and the text in the box, wait in the new
   chat's box.
10. When the link to a remote machine drops, the chat shows
    **Reconnecting** above the box and goes on where it stopped once the
    link is back. After a Herdr restart, a chat pane attaches again to its
    host, which kept running.

To move a session between its chat and Claude Code in a terminal, use the
Terminal | Chat switch in the pane header. It shows while the pointer is on
the header, and it offers only the side the pane does not show now: the
terminal icon on a chat pane, the chat icon on a terminal pane.

- **Continue in a terminal** (the terminal icon) on a chat pane first
  checks that it can open a terminal for the session. It then opens a
  terminal in the session's folder, on the session's machine, and puts it
  in the chat pane's place at once. Only then does it stop the session's
  host. The terminal waits until the host has ended, then runs
  `claude --resume` with the session's current id (the new one after a
  `/clear`), inside your login shell, so you see Claude Code draw there as
  soon as the host is gone. A session with no message yet has no
  conversation to resume, so the terminal starts a new `claude` there
  instead. **Continue in chat** from that terminal continues whatever
  session it holds by then. Once Claude Code runs there, the chat pane
  closes. Until then the chat pane waits behind or beside the terminal and
  shows the switch's progress. When you exit Claude Code there, with
  `/exit` or otherwise, your shell stays, and so does the pane. Use it
  whenever the chat view has issues.
- **Continue in chat** (the chat icon) on a terminal pane opens no
  dialog. A chat pane takes the terminal's place at once, and shows the
  switch's progress. It ends Claude Code in the terminal for you: it types
  `/exit`, only while Claude Code is idle, and waits up to 30 seconds for
  Claude Code to exit. While Claude Code works, it types nothing and says
  why. It then continues the terminal's own session, which the
  `herdr-agent-chat` plugin recorded, or which an earlier **Continue in a
  terminal** labelled. When that session has no transcript yet, or the
  terminal names none, the chat starts a new session in the same folder on
  the same machine. You can type in the chat as soon as it shows its
  composer: a message sent before the chat reaches its host waits and goes
  out in order once it does. Once the chat is attached, the terminal is put
  away.
  A terminal that **Continue in a terminal** opened is closed, so no
  leftover shells pile up. A terminal you started keeps running its shell
  out of view, as Herdr's **Send back** does. When Claude Code
  is the terminal's own program, as after `hc run --bg claude`, `/exit`
  would close the terminal, so the chat types nothing and says so.
- When the pane you switch is the only pane in view in its tab, because
  it is alone there or zoomed, the new pane is zoomed over the old one as
  soon as it shows. You see the pane turn into the other view, and nothing
  else. Beside other panes, the new pane swaps into the old pane's slot,
  and the old pane waits beside it until the switch ends, because a zoom
  would hide your other panes too.
- When a step of **Continue in chat** fails, the chat pane says why and
  offers **Back to terminal**, which puts the terminal back in its place
  and closes the chat pane. The terminal is closed or put away only once
  the chat is attached, so you always keep the terminal or the chat.
- When a step of **Continue in a terminal** fails, a notice gives the
  reason, and the chat pane comes back to its place. That covers a host
  that does not end within 30 seconds, a terminal Herdr cannot open, and a
  Claude Code that does not start in the new terminal. A check that fails
  before the stop, such as a sessions list that fails, leaves the host
  running. When the host does not end, or Claude Code does not start in
  the new terminal, or its pane does not show in time, the switch ends
  that terminal. While the host runs, Claude Code never starts there. A terminal Herdr shows
  even later, or one beside a chat pane that Herdr would not close, still
  holds the session.
  While Claude Code runs in it, Resume, New chat and another switch in the
  chat start nothing and say why. Once Claude Code exits there, as after
  **Continue in chat** put the terminal away, it holds the session no
  longer. The switch ends no other terminal, and never kills
  or signals your terminals or a Claude Code process it did not start. It
  ends the host only through its stop command, and Claude Code in a
  terminal only through a typed `/exit`.
- Click the switch once. A second click while a switch runs, in either
  direction, only shows a notice.
- A chat pane opened before this version has no switch, because nothing
  recorded it as a session chat pane. The switch shows on chat panes that
  **Agent chat** or **Continue in chat** open from now on.

To go on with a Claude Code session that ran in a terminal, as a chat:

1. Exit Claude Code in the terminal. Continue in chat refuses while Claude
   Code still runs there, and never ends it for you.
2. Focus the terminal, on this computer or on another machine, open the
   command palette and run **Continue in chat**.
3. On this computer, the terminal's own last session is used when the
   `herdr-agent-chat` plugin recorded it. Otherwise a dialog lists the 20
   newest sessions of the terminal's folder on its machine, each with its
   first prompt and its age. Click one to continue it. A session that
   already runs in a chat shows as such and cannot be picked.
4. A chat pane opens to the right of the terminal. It resumes the session
   in a new host, in the session's folder, on the terminal's machine, and
   shows the conversation from Claude Code's transcript. The terminal pane
   stays as it is.

**Continue in chat** comes from the `agent-chat-pane` header, like
**Agent chat (terminal)** below.

To open a chat on a Claude Code session that already runs in a terminal:

1. Focus a terminal on this computer that runs Claude Code.
2. Open the command palette and run **Agent chat (terminal)**.
3. The panel opens in a new pane to the right of the terminal.

**Agent chat (terminal)** comes from the `agent-chat-pane` header, so it
works only in a layout whose pane header is `agent-chat-pane`. It goes away
in a later unit, now that **Continue in chat** exists.

To see the host's own terminal output while you develop, add
`"agent-chat.showHost": true` to `~/.config/herdr-app/settings.json`. Each
chat pane opened after that shows a **Host terminal** toggle at the top.
Open it to see the host's last 40 lines, read again every 2 seconds.

The pane header switches between the terminal and the chat, and
**Jump to latest** on the chat pane jumps to the newest row. Click a folded
row or an answered question to open or close it.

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
| `s` | Send a queued message now |
| `x` | Stop Claude's turn |
| `a` or Tab | Go to the question or approval card |
| `i` | Go to the message box |
| Esc | Show the terminal, or focus it when both panes show |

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
| Esc or Tab | Back to the chat |

On the row to type your own answer, Space or Enter starts typing. While you
type, Enter keeps the text and goes to the next question, and Esc keeps the
text and stops typing. Option+Tab moves to the answer's attachments. A
session pane's card takes no attachments.

While the message box or a row of attachments holds the keyboard, these keys
go there and not to the card, and the card does not show its key hint. Press
Esc to leave the message box.

### Keys on an approval card

| Key | What it does |
| --- | --- |
| `j` or Down | Next option or row |
| `k` or Up | Previous option or row |
| Home, End | First option, the terminal button |
| Space or Enter | Answer with the option, or press the button |
| Esc or Tab | Back to the chat |

On a row to add a note to Claude, Space or Enter starts typing. While you
type, Enter answers with the note, and Esc keeps the text and stops typing.

A session pane's approval card has no terminal button. End goes to **Deny
and stop**. On its note row, Enter keeps the note and moves to **Deny**,
which sends it.

### Keys in the message box

| Key | What it does |
| --- | --- |
| Enter | Send |
| `/` at the start | List the commands |
| Up, Down, Ctrl+P, Ctrl+N | Move through the command list, showing the highlighted command in the box |
| Tab, or Enter on part of a name | Put the picked command in the box |
| Esc with the command list open | Close the list and put back what you typed |
| Shift+Enter | New line |
| Cmd+Shift+Backspace | Clear the box |
| Cmd+O | Pick files to attach |
| Enter inside an open code fence | New line |
| Option+Tab | Move to the attachments |
| Esc | Leave the box |

### Keys on the attachments

| Key | What it does |
| --- | --- |
| Left, Right, `h`, `l` | Pick the previous or next attachment |
| Backspace or Delete | Remove the picked attachment |
| Esc or Shift+Tab | Back to typing |

## Update

Every commit to `main` ships. There are no version numbers.

- The mods never update by themselves. Pull the clone, then replace both
  folders:

  ```sh
  git -C herdr-extensions pull
  rm -rf ~/.config/herdr-app/mods/agent-chat ~/.config/herdr-app/mods/agent-chat-pane
  cp -R herdr-extensions/agent-chat/mods/agent-chat ~/.config/herdr-app/mods/agent-chat
  cp -R herdr-extensions/agent-chat/mods/agent-chat-pane ~/.config/herdr-app/mods/agent-chat-pane
  herdr-app check ~/.config/herdr-app/mods/agent-chat
  herdr-app check ~/.config/herdr-app/mods/agent-chat-pane
  ```

- The plugin updates to the latest `main`:

  ```sh
  claude plugin marketplace update herdr-extensions
  claude plugin update herdr-agent-chat@herdr-extensions
  ```

  Restart each Claude Code session in Herdr afterwards.

## Remove

1. Close every chat panel.
2. Point your layout's pane header back at `"mod": "pane"`, and remove the
   `agent-chat-pane.toggle` key from `~/.config/herdr-app/keys.json`.
3. Delete the mods and the image links:

   ```sh
   rm -rf ~/.config/herdr-app/mods/agent-chat ~/.config/herdr-app/mods/agent-chat-pane
   rm -rf ~/.config/herdr-app/mods/agent-chat-images
   ```

4. Remove the plugin. Remove the marketplace too, if you use no other plugin
   from it.

   ```sh
   claude plugin uninstall herdr-agent-chat@herdr-extensions
   claude plugin marketplace remove herdr-extensions
   ```

5. Delete the folder the mod and the plugin share,
   `~/.config/herdr-app/agent-chat`:

   ```sh
   rm -rf ~/.config/herdr-app/agent-chat
   ```

## Limits

- The switch, **Jump to latest** and Cmd+Shift+J need the
  `agent-chat-pane` header in your layout and the key in `keys.json`.
  Cmd+Shift+J works only for a terminal and its terminal chat panel.
  Without them the panel has no header buttons. G or End still jumps to the
  newest row, and Esc to the terminal.
- The chat pane takes the keyboard up to a quarter second after it is
  shown.
- Stop checks the terminal just before it presses Esc. A question or
  permission prompt that opens in the moment after that check gets the Esc,
  which cancels it.
- Typed text in a card is pasted into the terminal. If you press a key in the
  terminal in the moment after the card's last check, that key can mix in
  with the answer.
- The **Files** picker browses this Mac only.
- The command list holds Claude Code's own commands as the panel knows
  them. A command added in a newer Claude Code does not show until the
  panel learns it, but typing it still sends it. A command from a folder
  shows the next time you type `/` after it lands on disk.
- A menu command sent from the chat leaves its menu open in the terminal.
  Answer or close it there before you send from the chat again, or the
  next message can go to that menu.
- Herdr's own alert for a waiting agent can fire before the card answers.
- A session started before the current hooks were installed gets no card
  until it restarts.
- The card does not type an answer that holds a line break or starts with a
  dash, or a question with more than 8 options. Answer those in the terminal.
- The approval card checks prompts of `Bash`, `Write`, `Edit` and MCP tools.
  For any other tool it shows the call and leaves the prompt to the terminal.
- Two sub-agents of the same type that ask for the same call show the same
  prompt, and the approval card cannot tell them apart.
- The plugin runs a hook before every tool call, to match a permission
  prompt to its call. It adds a Node.js start to each tool call in Herdr.
- The panel works only for a terminal on this computer.
- The panel keeps the last 200 messages sent from the box for each
  terminal in Herdr's local storage, with the paths attached to each, so it
  can tell them from pastes and show their attachments. That
  storage is an unencrypted file.
- The SVG files for pasted and tool images hold copies of those images,
  and a dropped screenshot thumbnail is kept as a copy. They keep the
  permissions of other new files in `~/.config/herdr-app`.
- A new thumbnail can take several seconds to draw. It shows "Loading" until
  then.
- An SVG file named in a reply can pass the panel's checks and still make
  the panel slow while it draws, through a filter or marker that a style
  block applies to many elements, a mid marker on a path with many points,
  or a filter with heavy settings.

## Requirements

- Herdr.app and Claude Code. The cards were measured on Claude Code 2.1.332.
- Node.js on the `PATH` of Claude Code's hooks. Without it, the hooks do
  nothing and the dialog shows as usual.

## How it works

The plugin and the mod talk through files in `~/.config/herdr-app/agent-chat`.
Those files hold each open question, each open permission prompt, each
agent's current tool call, and each terminal's last final message as plain,
unencrypted JSON. A permission prompt and a tool call carry the call's full
input, such as a Bash command or a file's new content. Those two files are
readable by your user only. A turn's end, a new session and the panel's sweep
remove them.
[docs/bridge-protocol.md](docs/bridge-protocol.md) is that contract.
[docs/HANDOFF.md](docs/HANDOFF.md) is the first design brief.

## Tests

The tests stub Herdr's modules, so they need Node.js but not Herdr. The host
tests run `mods/agent-chat/host/host.mjs` against a fake `claude` that
replays the recorded sessions in `test/fixtures/stream/`, so they need the
host's SDK installed first.

```sh
(cd mods/agent-chat/host && npm ci --omit=optional)
npm test
```

## License

- MIT, copyright 2026 Mike Bronner. See [`LICENSE`](../LICENSE).
- The Lucide icons keep their own license in
  `mods/agent-chat/LICENSE-Lucide.txt` and
  `mods/agent-chat-pane/LICENSE-Lucide.txt`.
