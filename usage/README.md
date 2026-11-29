# usage

A mod for [Herdr.app](https://herdr.dev). It shows plan usage for every Claude
Code and Codex account on this computer and on every connected remote machine,
in the sidebar under the agents list.

![Usage](./preview.png)

The preview shows the block folded, then unfolded, with made-up names and
figures.

## What it does

- Finds every account by itself. You configure nothing.
  - **Claude Code:** each `~/.claude` and `~/.claude-*` folder that is signed
    in, plus `CLAUDE_CONFIG_DIR`.
  - **Codex:** `~/.codex`, each `~/.codex-*` folder, and `CODEX_HOME`.
- Asks each machine with a small shell probe that Herdr runs there through its
  `exec`. Nothing is installed on a remote. The probe needs only `curl` and
  stock tools.
- Reads the same usage that each agent shows itself:
  - Claude accounts read Anthropic's usage endpoint, as Claude Code's `/usage`
    does.
  - Codex accounts read the endpoint Codex itself calls.
- Keeps sign-in tokens safe:
  - A token goes from the keychain or the sign-in file to `curl` on its input,
    and nowhere else. It is never in a process argument, a log or a file.
  - It never refreshes a token. A refresh would sign the agent out.
- Asks each machine every 15 minutes, and later when a vendor rate-limits it.
  The refresh button in the header asks every machine at once. While the
  window is hidden, it asks nothing.
- Keeps the last figures through a restart, and shows them dimmed when a newer
  check failed.

## What each row means

The block starts folded. Click the "Usage" header or any mascot to unfold it,
and click the header again to fold it. The block remembers the choice.

The block sets its own height. Folded, it is as tall as its header and its
rows of marks, and the lists above it take the rest of the sidebar. Unfolded,
it grows to 360 px, room for about two cards and the head of a third, and the
cards scroll inside it. On the narrow rail it is as tall as its rows.

One account signed in on several machines is one account here: the mod
matches the agent, the email address and the organization, and shows the
figures from the newest check. When the same account fails on another
machine, that machine's reason still shows on the card and on hover.

- **Folded:** one mark per account, in one row. Claude Code accounts come
  first, then Codex. Each mark shows the account's tightest limit:
  - **Claude Code:** a pixel mascot traced from Claude Code's own mark. The
    whole mascot takes that limit's color, so it turns from green to red as
    the limit is used.
  - **Codex:** the Codex logo shape alone, as tall as the Claude mascot,
    with no square behind it and no face. The whole logo takes that limit's
    color, so it turns from green to red as the limit is used. It is grey
    when the account is idle, and in the alert color when it has an error.
    The shape comes from Herdr's own Codex icon, from LobeHub's icon set
    (MIT).
  - **Mood**, for the Claude mascot: calm below 50%, squinting below 75%,
    sweating below 90%, panic from 90%. A limit the vendor flags as a warning
    is at least sweating. Asleep, in grey, is an idle account with no figures.
    Knocked out, with crossed eyes and in the alert color, is an account with
    an error. An account that shows kept figures keeps its last look, dimmed.
  - Hover a mark for the account, its plan, its machines, every limit with its
    percent and reset, its credits, and the reason when it failed.
  - A machine that cannot be read, or is still being checked, is a small chip
    after the marks. Hover it for the machine and the reason.
- **Unfolded:** a line for each machine that cannot be read, then one card per
  account.
  - **Card head:** the account's mark, its label and the plan name in a pill,
    as the agent itself names the plan. The label comes from the email address
    or the organization. Hover it to see the email address.
  - **Machines:** a muted line naming every machine the account is signed in
    on. A machine where it failed is marked with "!", unless the reason is
    quiet, such as idle. Its reason shows on its own line, such as "studio:
    The login keychain is locked".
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
| Codex keeps the sign-in in the keyring | The probe reads only `auth.json`. Use the file store to see this account. |
| API key, or no plan limits | Nothing to do. That account has no plan limits. |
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
passed on Node.js 24.20.0.

```sh
npm test
```

To build the mod again from a description, read [RECIPE.md](RECIPE.md).
