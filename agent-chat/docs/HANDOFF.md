# Handoff: herdr-agent-chat

Start-of-project brief, written 2026-11-26 from a research session. Nothing is built yet. The repo holds only `LICENSE`, `.gitignore` and this file. The GitHub repo `mike-bronner/herdr-agent-chat` exists, is public and is empty.

## Goal

A Herdr desktop app mod that gives Mike one clean chat surface for his Claude Code orchestrator sessions:

- Show the orchestrator's final message for each turn, not the full transcript.
- Catch every `AskUserQuestion` call before the terminal dialog appears and render it as a rich card in the mod: question, header, every option with its full description, previews, and multi-select.
- Send the chosen answer back to Claude Code programmatically, so the terminal dialog never shows.
- Offer extra answers Claude did not include, such as "Explain more" or "Compare these", sent back as a free-text answer.
- Later: approve or deny permission prompts from the mod, and a "Needs you" list across sessions.

## Why a custom mod

Mike has tried several chat-style interfaces for agents, and none stuck. Every one of them shows the whole conversation. The value here is filtering: only the final message and the open decision. These were looked at and ruled out as the answer:

| Tool | What it does | Why it is not enough |
|---|---|---|
| Flockbook (minchenlee/flockbook, MIT) | Herdr app mod and native macOS app. Renders session logs as chat, Needs-you list, question and approval cards, phone access | Shows the full transcript. No way to add options or rework a question. Its code is a useful reference for card UI and input handling |
| Claude Code Agent View (`claude agents`) | Built-in list of sessions and which ones wait for input | Closest to the goal, but a research-preview TUI with no extra detail or options |
| d-kimuson/claude-code-viewer | Web client with opt-in AskUserQuestion support | Another full chat client, outside Herdr |

Also seen: Conductor, Nimbalyst (successor of Crystal), the Claude desktop app. All are general chat clients.

## Verified facts

### Claude Code hooks (https://code.claude.com/docs/en/hooks)

- A `PreToolUse` hook with matcher `AskUserQuestion` receives the tool input on stdin before any dialog shows.
- To answer programmatically, the hook returns `permissionDecision: "allow"` together with `updatedInput`. `updatedInput` replaces the whole input, so it must echo the original `questions` array and add `answers`. Returning `"allow"` alone is not enough for this tool.
- `answers` maps each question's text to the chosen option label. Multi-select answers join labels with commas.
- Example output from the docs:

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "allow",
    "updatedInput": {
      "questions": [
        {
          "question": "Which framework?",
          "header": "Framework",
          "options": [{"label": "React", "description": "Component library"}, {"label": "Vue", "description": "Progressive framework"}],
          "multiSelect": false
        }
      ],
      "answers": {"Which framework?": "React"}
    }
  }
}
```

- `PermissionRequest` hooks answer approvals with a `decision` object: `behavior` (`"allow"` or `"deny"`), `updatedInput` and `updatedPermissions` for allow, and `message` and `interrupt` for deny. Exit code 2 is not read as a decision on this event.
- `Stop` and `SubagentStop` hooks get `last_assistant_message`, the final assistant text of the turn. The docs recommend it over reading the transcript, which is written asynchronously and can lag.
- `Notification` hooks have the matcher values `permission_prompt`, `idle_prompt`, `agent_needs_input`, `agent_completed` and others.
- Hook types include `command` and `http` (POSTs the event JSON to a URL, with `onFailure: "continue"` or `"block"`, Claude Code v2.1.295 or later).
- Default timeout is 600 seconds for `command` and `http` hooks.
- Multiple `PreToolUse` hooks: decision precedence is `deny` > `defer` > `ask` > `allow`. How two hooks that both return `updatedInput` combine is not documented. As of workbench-core 0.66.0, no workbench plugin hook matches `AskUserQuestion`.

### Herdr desktop app (source: `~/.config/herdr-app/AGENTS.md` and `~/.config/herdr-app/gpui-kit.d.ts`)

- Two programs. `herdr-app` is the window, with spaces, tabs, layouts and panels. herdr-core (`hc`) runs every terminal and agent, and keeps them running when the window closes.
- The app has only mods (`~/.config/herdr-app/mods/<name>/`) and layouts (`~/.config/herdr-app/layouts/<name>.json`). It has no plugins. Plugins with `[[startup]]` processes belong to the older `herdr server` TUI (`~/.config/herdr`) and do not apply here.
- Layouts are declarative JSON and run no code.
- Mods are trusted JS with unrestricted commands and network access. They are network clients only: `net.connect`, `WebSocket.connect` and `fetch`. A mod cannot listen on a port.
- Mod file access: `fs/promises` reads anywhere in home and writes only under `~/.config/herdr-app`. `herdr.readTextFile` and `herdr.writeTextFile` also exist.
- Useful mod APIs: `herdr.agents()` (live status per agent: `working`, `blocked`, `done`, `idle`), `herdr.spaces()`, `herdr.exec`, `herdr.hc(args)`, `herdr.run(name, args)` for app commands, `shared` and `setShared` for state shared between mods, and `nextCommand()` for key commands.
- `hc` commands: `hc ls --json`, `hc read <t>`, `hc send <t> "text"` (paste text and press enter), `hc keys <t> enter|esc|up|ctrl+c`, `hc wait <t>`, `hc events` (follow changes live), and `hc run --bg --label k=v -- <cmd>` for a long-running program under herdr-core.
- Every terminal Claude Code runs in carries `HC_TERMINAL_ID` (such as `t1`) and `HC_TERMINAL_SOCKET` in its environment. A hook should inherit these, which lets it tag each question with its terminal. Check that a hook subprocess really inherits them.
- `herdr-app check <mod folder>` validates a mod. `herdr-app --skill` and `hc --skill` print the full manuals.

## Recommended design

Three pieces:

1. **Hooks** (Claude Code side): a `PreToolUse` hook on `AskUserQuestion`, and a `Stop` hook. Later, a `PermissionRequest` hook.
2. **Bridge**: a file handoff in a folder under `~/.config/herdr-app`, the one place mods can write.
3. **Mod** (Herdr app side): a panel that sits beside the terminal in a layout.

Flow for a question:

1. Claude Code calls `AskUserQuestion`. The hook reads the input and writes `<bridge>/questions/<id>.json` with the input, `session_id`, `cwd` and `HC_TERMINAL_ID`.
2. The hook checks the mod's heartbeat file. If it is stale or missing, the hook exits at once with no output, so the normal terminal dialog appears. A closed mod must never hang a session.
3. The mod sees the question, renders the card and writes `<bridge>/answers/<id>.json`.
4. The hook reads the answer, returns `allow` with `updatedInput` (original questions plus `answers`), and cleans up both files.
5. If no answer arrives before the hook's own deadline, the hook exits with no output and the terminal dialog appears.

Flow for a final message: the `Stop` hook writes `last_assistant_message` to `<bridge>/messages/<HC_TERMINAL_ID>.json`, and the mod renders the latest one per terminal.

Bridge alternatives, if the file handoff proves weak:

| Option | Pros | Cons | Grade |
|---|---|---|---|
| File handoff (recommended) | No extra process | Needs a heartbeat check | A |
| Listener started by the mod with `hc run --bg --label`, plus an `http` hook | Fallback built in via `onFailure` | A process to manage | B |
| A launchd daemon | Independent of Herdr | Outside Herdr, more setup | C |

## Open questions to settle first

Settle each with a small spike before building on it:

1. Does a hook subprocess inherit `HC_TERMINAL_ID` from the Claude Code process?
2. What does Claude Code do with an `answers` value that is free text and not one of the option labels? The "Explain more" and "Compare" answers depend on this. The terminal dialog's "Other" suggests it works, but this is not verified.
3. Which folder should the bridge use? Check `~/.config/herdr-app/data` and the mod storage conventions in `AGENTS.md`.
4. How does a mod notice new files? Polling with `cx.timer` versus another signal.
5. Where do the hooks live? Options: a section in `~/.claude/settings.json`, or a small Claude Code plugin shipped from this repo. A plugin keeps the hooks versioned beside the mod. This is Mike's decision.
6. Does the `Stop` hook's `last_assistant_message` hold the full final text, Markdown included?

## Suggested units

1. **Spike:** answer open questions 1, 2 and 6 with a throwaway hook that logs its stdin and environment.
2. **Bridge and hooks:** the `PreToolUse` and `Stop` hooks, the file protocol, the heartbeat and the fallback, with tests.
3. **Mod panel:** question cards (single and multi-select, previews, descriptions), the final-message view, and the answer write-back.
4. **Extra options:** "Explain more" and similar free-text answers.
5. **Approvals and Needs-you list:** a `PermissionRequest` hook, plus a list built from `herdr.agents()`.

## Reference repos and files

- `~/Developer/herdr-plugin-project-finder/mods/project-finder/` is an existing app mod by Mike: `mod.json`, `main.js`, and the overlay and palette setup. `README.md` there shows the install and check steps.
- `~/Developer/herdr-browser-panel/` is a public app mod repo with the house layout: `mods/`, `RECIPE.md`, `README.md`, `preview.png`, `test/`, `tools/` and `package.json`. Copy its structure and conventions.
- `~/.config/herdr-app/AGENTS.md` is the app's own guide for agents writing mods. Read it first.
- `~/.config/herdr-app/gpui-kit.d.ts` and `herdr.d.ts` are the mod API types. The app rewrites them, so never edit them. The `.gitignore` already excludes per-mod copies.
- Flockbook's source (github.com/minchenlee/flockbook, MIT) is a reference for card UI and for how it sends answers.

## Constraints

- No comments or docblocks in code.
- Mike's sessions route every decision through `AskUserQuestion`, so a session that hangs on a hook is a serious failure. The fallback to the terminal dialog is a hard requirement.
- Never edit `AGENTS.md` or the `.d.ts` files in `~/.config/herdr-app`.
- A closed Herdr window or a stopped mod must leave every Claude Code session working exactly as it does today.

## Draft acceptance criteria

1. When the mod is running, an `AskUserQuestion` call shows as a card in the mod, and no dialog appears in the terminal.
2. Picking an option in the mod resumes Claude Code with that answer, for single-select, multi-select and multi-question calls.
3. When the mod is not running, the terminal dialog appears within two seconds of the call.
4. When no answer arrives before the deadline, the terminal dialog appears and the session goes on.
5. The mod shows the latest final message for each terminal that has one.
6. Each card is tied to the terminal that asked, and answering one terminal's question never answers another's.
7. Tests cover the hook's answer, fallback and timeout paths.
