# Usage

A block in Herdr's sidebar, under the agents list, that shows plan usage for every Claude Code and Codex account on this computer and on every connected remote machine. It finds the accounts by itself. For each Claude account it shows the 5-hour and weekly limits with their resets, each model's own weekly limit, usage credits when the plan has them, and the plan name. For each Codex account it shows each limit window and its credits. A row that cannot get its figures states why, and every other row still shows. A refresh button asks every machine again.

![Usage](preview.png)

The preview shows the Usage block folded, then unfolded, with three machines: Claude accounts with and without credits, one of them signed in on two machines, a Codex account, an account whose keychain is locked, an idle account, and an unreachable remote. Herdr drew it from made-up names and figures.

## What you see

- **Header:** "Usage" and a ▸ or ▾ on the left in the theme's `dim` color, and a refresh icon on the right. Clicking "Usage" folds or unfolds the block. The choice is saved in the mod's `localStorage` under `view`, and the block starts folded. While a probe runs, the refresh icon is a spinner. Its tooltip says when the figures were last updated.
- **Accounts:** one account signed in on several machines is one account. Two accounts match when the agent, the email in any case and the organization are the same. An account with no email never matches another. The account shows the figures from its newest check: the time of its last good figures, from `fetchedAt` or the kept figures' time. On a tie, the first copy found wins. A copy that failed on another machine keeps its reason: it shows on the card and in the tooltip as `<machine>: <reason>`.
- **Marks:** each account's tightest open limit sets its mark. With figures but no open limit, the mark is calm and empty.
  - **Claude Code:** a 16 by 10 pixel grid traced from Herdr's `icons/claude.svg`, which is Claude Code's own mark, at 1.5 svg units a pixel, in its own `#D97757`. Each color is a set of absolutely placed `div` rectangles, worked out once when `mascot.js` loads, so a first draw does no pixel work. The share of the grid's columns equal to the used percent, rounded, takes the limit's color, from the left. The rest keeps `#D97757` at `59` alpha.
  - **Codex:** `mods/usage/codex.svg`, the cloud path with its `>_` cut out, taken alone from Herdr's `icons/codex.svg` (LobeHub's icon set, MIT), without its white rounded square or gradient. The file fills with `currentColor` and its `viewBox` is `2.7 2.7 18.6 18.6`, the cloud's bounds, so the shape fills its box. It is drawn with `svg()` in the limit's color, as tall as the Claude mascot beside it: 20px folded, 10px in a card head. No badge, no face and no box. With figures but no open limit it takes the 0% color. `dim` for `sleep`, the alert color for `ko`.
  - **Mood**, by the limit's level: `calm` below 50%, `squint` below 75%, `sweat` below 90% with a drop in `ansi4`, `panic` from 90%, with the Claude mascot's arms up. A vendor severity of warning makes the level `high` at least, so the mood is `sweat` at least. `sleep`, in `dim`, for an account with no figures that is idle, rate limited or quiet. `ko`, in the alert color with crossed eyes, for an account with an error.
- **Folded:** one row, wrapping when it must. One mark per account: the Claude mascot at 2px a pixel, the Codex logo at 20px. Claude accounts come first, then Codex, with a 1px divider between them. No machine headers and no figures as text.
  - No mark has a box, background or border behind it. The account nearest its limit stands out only by its own drain and mood.
  - Kept figures of a failed account, or of a machine that cannot be read, show at half opacity, with their last mood.
  - Tooltip: the label, plan and machines, then the reason when it failed, then each other machine's reason as `<machine>: <reason>`, then one line per limit with its percent and reset, then the credits line.
  - A machine with a notice adds a chip after the marks: "×" and its name in the alert color, or "…" in `dim` for a quiet notice. The tooltip is the machine's name, then its notice.
  - Clicking a mark unfolds the block.
- **Height:** the block sizes itself with `run("layout.resize", { id, px })`. The id is the first `block` in `layout()` whose `content.mod` is `usage`. With none, or during `herdr-app check`, it resizes nothing. Folded, it measures the mark row with `on_size_change`, divides by `settings().zoom`, and asks for the 34px header, the 1px top border and the row, rounded up. Unfolded, it asks for 360px: about two cards and the head of a third, under half of a laptop sidebar, so the spaces and agents lists keep the larger share. The cards scroll inside. On the narrow rail it asks for its rows and the border. It asks for a height only when the height changes, and folding asks for the last folded height again.
- **Unfolded:** no machine headers.
  - **Machine notice**, first, for each machine that has one: "Connecting…", "Unreachable · Herdr cannot reach this machine", "Checking…", "Not checked yet", "No Claude Code or Codex sign-ins found", or the probe's error. With more than one machine, the machine's name comes first.
  - **Account card**, with a border. The head is the account's mark, the label, 12.5px, and the plan name on the right, in a pill tinted with the theme's `ansi5` color. The head's tooltip is the email address. Under it, in `dim`, the machines the account is on, such as `This computer · studio`. A machine where a copy failed takes the reason's color and, unless the reason is quiet, a ` !` after its name. Its tooltip is the reason.
    - A Claude label is the email's local part, or the organization name when there is one.
    - A Codex label is the email's local part, or the plan, or the folder name.
  - **Account notice**, under the machines when the copy shown failed: the reason. Then one line for each other copy that failed, `<machine>: <reason>`, in the reason's color. Idle reads "Idle since <time> · open Claude Code to refresh" or the same with Codex. Rate limited reads "Rate limited by Anthropic · retrying <time>" or the same with OpenAI.
  - **Limit row**, 18px high, 11.5px text: the name in a 48px column, a 4px rounded bar that fills the space left, the percent in a 32px column in the limit's color, and the reset in a 68px column.
    - Claude names: `5-hour`, `Weekly`, then the model's name for each per-model weekly limit. The Sonnet-only weekly limit is left out unless the account's `planType` is `max` or `team`, or it has none, as `/usage` does.
    - Codex names: the window's length, such as `5-hour`, `Weekly` or `30-day`. A named limit, such as `Code review`, gets a heading row above its windows.
    - Reset: `in 2h 10m` for the 5-hour limit and for Codex windows of a day or less, a day and time such as `Thu 9am` for longer ones, a date such as `Dec 4` for a Codex reset six days or more away, `not started`, or `reset`.
  - **Credits row:** for Claude, the same row with a bar in `ansi5`, the warning color when the vendor flags it, or `ansi1` when capped. A capped account reads 100%, as `/usage` draws its capped bar. Under it, in 10.5px `muted`: the amount used, the cap, the balance and auto-reload. Then "Resets Dec 1" from the credits' reset time, or "You've hit your monthly spend limit · Resets Dec 1" in the alert color when capped. "off" with the reason when credits are off and not capped. For Codex, the balance, "available" or "unlimited".
- **Colors:** the drain, the Codex logo, each limit's bar and percent, and the narrow rail's percent blend in RGB by the limit's own percent between fixed stops. On a dark theme: `#4ade80` at 0%, `#facc15` at 50%, `#fb923c` at 75%, `#ef4444` at 90%, `#be123c` at 100%. On a light theme, when the theme's `chrome` color has a luminance above 0.5: `#16a34a`, `#ca8a04`, `#ea580c`, `#dc2626`, `#9f1239`. A vendor severity of warning raises the percent used for the color to 75 at least, and a higher severity to 90. The Claude mascot's mood still follows the level. Credits keep their own colors.
- **Dimmed figures:** at half opacity when the account's last check failed, or when the machine's own check failed or it is not reachable. They are the last good figures.
- **Narrow rail:** below 160px wide, at the person's zoom, the header goes away. Each account is one 22px row: its tightest open percent in its color, a dim dash when no limit is open, or when it has no figures and its reason is not an error. An account in error shows its kept percent at half opacity, or "!" in the alert color when it has no kept figures. Then one row for each machine notice: "×" in the alert color or "…" in `dim`. An account's tooltip is the same as the folded mark's. A notice's tooltip is the machine's name, then the notice.

## How it behaves

- **Accounts, found by the probe on each machine:**
  - Claude Code: each `~/.claude` and `~/.claude-*` folder, plus `CLAUDE_CONFIG_DIR`. A folder counts when its `.claude.json` holds an `oauthAccount` with an email. For `~/.claude`, `~/.claude.json` counts too.
  - Codex: `~/.codex`, each `~/.codex-*` folder, and `CODEX_HOME`. A folder counts when it holds `auth.json`, `config.toml` or `version.json`.
- **Claude token:** on macOS, from the login keychain, service `Claude Code-credentials` for `~/.claude` and `Claude Code-credentials-<first 8 hex of the folder path's SHA-256>` for every folder. Then the folder's `.credentials.json`. The live token wins, or else the one that expired last.
- **Codex token:** `access_token` in `auth.json`, with `account_id` sent as `chatgpt-account-id`. The email and plan come from the `id_token` claims.
- **Requests:** `curl` to `https://api.anthropic.com/api/oauth/usage` for Claude and `https://chatgpt.com/backend-api/wham/usage` for Codex, with a 5 second connect timeout and 10 seconds in all. The token goes in on `curl`'s standard input as a header, never as an argument.
- **No refresh:** an expired token is not refreshed, because a refresh would sign the agent out. The row reads idle until the agent is used again.
- **Reasons, one per account:** `idle`, `rate-limited`, `keychain-locked`, `no-token`, `credentials-unreadable`, `token-rejected`, `not-signed-in`, `keyring-store`, `api-key`, `no-data`, `no-curl`, `network`, `http-error`, `bad-response`, `probe-error`, and `unreadable` when the mod cannot read the probe's answer for the account. `no-data` and `api-key` are quiet, idle is quiet, rate-limited is a warning, the rest are alerts.
- **Timing:** a tick every 5 seconds starts a probe for each machine that is due. A machine is due 15 minutes after its last attempt, or after the vendor's `Retry-After` when that is longer. A probe times out after 60 seconds.
- **Machines:** all are asked at once. A remote is asked only when Herdr reports it ready. A remote that comes online is asked on the next tick.
- **Refresh button:** asks every reachable machine at once, except a machine whose probe still runs.
- **Hidden window:** no probe until the window shows again.
- **Restart:** the figures are saved in the mod's `localStorage`, so they show at once, and the 15 minutes run on from the saved attempt.
- **A failed check:** the account keeps its last good figures and plan, dimmed, under the reason.
- **`herdr-app check`:** starts no timer and runs no probe.

## Built from

- `mods/usage/mod.json`: `{ "place": "none", "title": "Usage" }`. The block goes into the `children` of the `sidebar-lists` column, after `agents`, by hand: `{ "id": "usage", "type": "block", "content": { "mod": "usage" }, "size": { "px": 70 } }`. It has no `min`, because a `min` above the folded height leaves space under the marks. The blocks above it keep their `weight` sizes, so they take the space it frees.
- `probe.sh`: a POSIX `sh` script, run as `/bin/sh -c <script> probe` through Herdr's `exec` with `on` set to the machine. It prints one JSON object: `{ version: 1, machine: { host, os }, generatedAt, accounts: [...] }`. Each account has `agent`, `name`, `folder`, `label`, `email`, `organization`, `plan`, `planType` (the raw subscription type in lower case, or null) and `usage`. `usage` is `{ ok: true, limits, credits }` or `{ ok: false, error, message }`, with `retryAfter` or `expiredAt` when they apply. It uses `curl`, `awk`, `sed`, `tr`, `base64` or `openssl`, `shasum` or `sha256sum`, and `security` on macOS.
- `usage.js`: pure values and functions with no `herdr` import. `REFRESH_MS = 900000`, `TICK_MS = 5000`, `PROBE_TIMEOUT_MS = 60000`.
  - `parseProbe` checks the probe's answer and turns any part it cannot read into an `unreadable` reason for that account alone.
  - `merge` keeps the last good figures of a failed account. `waitMs` and `isDue` set the timing.
  - `level` and `worst` pick the mascots' moods and the limit each mark and the narrow rail show. `heat` blends a limit's color, and `isLight` picks the light blend. The text helpers make the labels, resets, credits and notices.
  - `sonnetOnly` and `showsSonnet` apply `/usage`'s plan rule for the Sonnet-only weekly limit, read from the probe's `planType`. `accountKey` matches one account across machines. `CAPPED` and `creditsReset` make the credits note, and a capped account's credits read 100%.
- `mascot.js`: the Claude pixel grid and its moods, `CODEX_LOGO`, `gridOf`, `sprite`, `moodOf`, `drainedColumns` and `pieces`. No `herdr` import.
- `main.js`: the `View`, with `div` and `svg` from `gpui-kit`, and `v_flex` and `h_flex` from `gpui-base`. It draws the Codex logo from the mod's own `codex.svg`. Element ids join the machine part and the account part with `:`, as in `usage-m:studio:a0`, and a machine name's `%` and `:` are percent-encoded, so two machines' ids never collide. It reads `exec`, `readTextFile`, `appHome`, `machines`, `checking`, `settings`, `theme`, `window`, `run` and `layout` from `herdr`. It reads the probe from `${appHome()}/mods/usage/probe.sh` before each run.
- `refresh.svg`: the refresh icon. The spinner is Herdr's own `mods/workspace-chrome/spinner.svg`.
- `test/usage.test.js`, `test/main.test.js` and `test/probe.test.js` run with `node --test`. The first two stub Herdr's modules. The probe tests run `probe.sh` against fake home folders, a fake `security` and a fake `curl`, so no real account or token is used.

## Watch out

- The folder must be named `usage`, because `main.js` reads `mods/usage/probe.sh` and draws `mods/usage/refresh.svg` and `mods/usage/codex.svg`.
- Never put a token in a process argument, a log, a file or a test fixture. Pass it to `curl` on standard input with `-H @-`, and clear the shell variable after the request.
- Never refresh a token. Claude Code and Codex each own their refresh, and a refresh from outside signs them out.
- Never install anything on a remote. Send the probe's text through `exec` each time.
- A failure in one account or one machine must stay on that row. Every other row keeps showing.
- Codex sign-ins kept in the system keyring cannot be read, and an API-key sign-in has no plan limits. Each says so on its row.
- The plan pill follows the agent's own naming. An idle time before today carries its date. Both can change with the agents, so do not hard-code their text.
- Built and tested against Herdr.app 0.1.18.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/usage` reports no errors, and `herdr-app status` lists none after the layout loads.
- `node --test` passes.
- The block shows under the agents list, with one account for each signed-in Claude Code folder and each Codex folder on every machine.
- A Claude account's 5-hour and weekly percents and resets match `/usage` in Claude Code for that account.
- A Codex account shows its windows, or says it has no plan limits.
- With the keychain locked, or a remote unreachable, that row states the reason and every other row still shows.
- The refresh button starts a check on every machine, and the spinner shows until it ends.
- Below 160px wide, each account shows one percent.
- Folded, every account is one mark in a single row whose drain and mood show its tightest limit, with all figures on hover. Unfolded, each account is one compact card with one row per limit and the machines it is on.
- Folded, the block is only as tall as its header and mark rows, with no box behind any mark. Unfolded, it is 360px tall and the cards scroll inside it. Folding returns it to the folded height.
- A cold start of Herdr with several accounts draws every mark, with no "This view could not be rendered" notice.
