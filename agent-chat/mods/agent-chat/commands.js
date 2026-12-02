export const MENU_ROWS = 8;

export const BUILT_IN = [
  { name: "add-dir", description: "Add a working directory", menu: true },
  { name: "advisor", description: "Let Claude consult a stronger model at key moments" },
  { name: "autocompact", description: "Set how full the context gets before auto-summarizing", chat: true },
  { name: "background", aliases: ["bg"], description: "Send this session to the background and free the terminal" },
  { name: "batch", description: "Plan a large change; background agents each open a PR", chat: true },
  { name: "branch", description: "Create a branch of the current conversation at this point" },
  { name: "btw", description: "Ask a side question without interrupting Claude" },
  { name: "bug", description: "Report a bug or share your session", menu: true },
  { name: "cd", description: "Move this session to a new working directory" },
  { name: "claude-api", description: "Reference for the Claude API and the Anthropic SDK", chat: true },
  { name: "clear", aliases: ["reset", "new"], description: "Start a new session with empty context", chat: true },
  { name: "code-review", description: "Review the current diff, or a PR, for correctness bugs", chat: true },
  { name: "color", description: "Set the prompt bar color for this session", chat: true },
  { name: "compact", description: "Free up context by summarizing the conversation so far", chat: true },
  { name: "config", aliases: ["settings"], description: "Open settings", menu: true, chat: true },
  { name: "context", description: "Show what fills the context", chat: true },
  { name: "copy", description: "Copy the last response to clipboard" },
  { name: "debug", description: "Turn on debug logging and investigate problems", chat: true },
  { name: "diff", description: "View uncommitted changes", menu: true },
  { name: "doctor", aliases: ["checkup"], description: "Check the health of your Claude Code install", menu: true, chat: true },
  { name: "effort", description: "Set the model's effort level", menu: true, chat: true },
  { name: "exit", aliases: ["quit"], description: "Exit Claude Code", ends: true },
  { name: "export", description: "Export this session to a file or clipboard", menu: true },
  { name: "fast", description: "Toggle fast mode", chat: true },
  { name: "feedback", description: "Send feedback to Anthropic or report a bug", menu: true },
  { name: "fewer-permission-prompts", description: "Add an allowlist for common read-only calls to cut permission prompts", chat: true },
  { name: "focus", description: "Toggle focus view: just your prompt, summary, and response", chat: true },
  { name: "fork", description: "Copy this conversation into a new background session and keep working here" },
  { name: "goal", description: "Set a goal Claude checks before stopping", chat: true },
  { name: "help", description: "Show help and available commands", menu: true },
  { name: "hooks", description: "View hook configurations for tool events", menu: true },
  { name: "ide", description: "Manage IDE integrations and show status", menu: true },
  { name: "init", description: "Initialize a new CLAUDE.md file with codebase documentation", chat: true },
  { name: "insights", description: "Generate a report analyzing your Claude Code sessions", chat: true },
  { name: "install-github-app", description: "Set up Claude GitHub Actions for a repository", menu: true },
  { name: "keybindings", description: "Open your keyboard shortcuts file" },
  { name: "login", description: "Sign in with your Anthropic account", menu: true },
  { name: "logout", description: "Sign out from your Anthropic account" },
  { name: "loop", description: "Run a prompt or slash command on a recurring interval", chat: true },
  { name: "mcp", description: "Manage MCP servers", menu: true, chat: true },
  { name: "memory", description: "Edit CLAUDE.md files and memory settings", menu: true },
  { name: "model", description: "Switch model", menu: true, chat: true },
  { name: "output-style", description: "List output styles or switch to one", chat: true },
  { name: "permissions", aliases: ["allowed-tools"], description: "Manage allow and deny tool permission rules", menu: true },
  { name: "plan", description: "Turn on plan mode or view the plan" },
  { name: "plugin", aliases: ["plugins", "marketplace"], description: "Manage Claude Code plugins", menu: true },
  { name: "privacy-settings", description: "View and update your privacy settings", menu: true },
  { name: "recap", description: "Generate a one-line session recap now", chat: true },
  { name: "release-notes", description: "View release notes", menu: true },
  { name: "reload-plugins", description: "Activate pending plugin changes in the current session", chat: true },
  { name: "reload-skills", description: "Pick up skills added or changed on disk during this session", chat: true },
  { name: "remote-control", aliases: ["rc"], description: "Control this session from your phone or claude.ai/code" },
  { name: "rename", aliases: ["name"], description: "Rename the current conversation", chat: true },
  { name: "restart", aliases: ["update"], description: "Restart Claude Code" },
  { name: "resume", description: "Resume a previous session", menu: true },
  { name: "rewind", aliases: ["checkpoint", "undo"], description: "Restore the code or the conversation to an earlier point", menu: true },
  { name: "run", description: "Launch and drive this project's app to see a change working", chat: true },
  { name: "sandbox", description: "Configure the bash sandbox", menu: true },
  { name: "schedule", description: "Create, update, list, or run cloud scheduled tasks", chat: true },
  { name: "security-review", description: "Complete a security review of the pending changes on the current branch", chat: true },
  { name: "simplify", description: "Review the changed code for reuse, simplification, and efficiency", chat: true },
  { name: "skills", description: "List available skills", menu: true },
  { name: "status", description: "Show version, account, model, MCP servers, and setup warnings", menu: true },
  { name: "statusline", description: "Set up Claude Code's status line" },
  { name: "tasks", aliases: ["bashes"], description: "View and manage this session's background work", menu: true },
  { name: "terminal-setup", description: "Set up the terminal for Claude Code" },
  { name: "theme", description: "Change the theme", menu: true },
  { name: "todos", description: "Clear the todo list" },
  { name: "update-config", description: "Configure Claude Code through settings.json", chat: true },
  { name: "upgrade", description: "Upgrade your plan for higher rate limits and more Opus", menu: true },
  { name: "usage", aliases: ["cost", "stats"], description: "Show session cost, plan usage, and activity stats", menu: true, chat: true },
  { name: "version", description: "Show this session's version" },
  { name: "voice", description: "Toggle voice mode" },
];

const unquote = (value) => {
  if (/^".*"$/.test(value)) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1);
    }
  }
  return /^'.*'$/.test(value) ? value.slice(1, -1).replace(/''/g, "'") : value;
};

export function frontmatter(text) {
  const head = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text ?? ""));
  const fields = {};
  if (!head) return fields;
  const lines = head[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const pair = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(lines[i]);
    if (!pair) continue;
    let value = pair[2].trim();
    if (/^[|>][+-]?$/.test(value)) {
      const block = [];
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || !lines[i + 1].trim())) block.push(lines[(i += 1)].trim());
      value = block.filter(Boolean).join(" ");
    } else value = unquote(value);
    fields[pair[1]] = value;
  }
  return fields;
}

const describe = (fields) => (typeof fields.description === "string" && fields.description.trim() ? fields.description.trim().replace(/\s+/g, " ") : null);

async function skillsIn(io, dir, prefix, source) {
  const found = [];
  for (const name of await io.list(`${dir}/skills`)) {
    const text = await io.read(`${dir}/skills/${name}/SKILL.md`);
    if (typeof text !== "string") continue;
    const fields = frontmatter(text);
    if (String(fields["user-invocable"]).trim() === "false") continue;
    found.push({ name: `${prefix}${name}`, description: describe(fields), source });
  }
  return found;
}

async function commandsIn(io, dir, prefix, source) {
  const found = [];
  for (const file of await io.list(`${dir}/commands`)) {
    if (!file.endsWith(".md") || file === ".md") continue;
    const text = await io.read(`${dir}/commands/${file}`);
    if (typeof text !== "string") continue;
    found.push({ name: `${prefix}${file.slice(0, -3)}`, description: describe(frontmatter(text)), source });
  }
  return found;
}

const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : null);

async function readJson(io, path) {
  try {
    return record(JSON.parse((await io.read(path)) ?? "null"));
  } catch {
    return null;
  }
}

async function pluginsOf(io, home, cwd) {
  const installed = record((await readJson(io, `${home}/.claude/plugins/installed_plugins.json`))?.plugins);
  if (!installed) return [];
  const layers = [`${home}/.claude/settings.json`, ...(cwd ? [`${cwd}/.claude/settings.json`, `${cwd}/.claude/settings.local.json`] : [])];
  const enabled = {};
  for (const path of layers) Object.assign(enabled, record((await readJson(io, path))?.enabledPlugins) ?? {});
  const found = [];
  for (const [key, on] of Object.entries(enabled)) {
    const plugin = key.split("@")[0];
    if (on !== true || !plugin || !Array.isArray(installed[key])) continue;
    const entry = installed[key].find((e) => typeof e?.installPath === "string" && e.installPath.startsWith("/") && (e.scope === "user" || (cwd && e.projectPath === cwd)));
    if (!entry) continue;
    const dir = entry.installPath.replace(/\/+$/, "");
    found.push(...(await skillsIn(io, dir, `${plugin}:`, "plugin")), ...(await commandsIn(io, dir, `${plugin}:`, "plugin")));
  }
  return found;
}

export async function readCommands(io, home, cwd) {
  const project = typeof cwd === "string" && cwd.startsWith("/") ? cwd.replace(/\/+$/, "") : null;
  const user = `${home}/.claude`;
  const found = [
    ...(project ? [...(await skillsIn(io, `${project}/.claude`, "", "project")), ...(await commandsIn(io, `${project}/.claude`, "", "project"))] : []),
    ...(await skillsIn(io, user, "", "user")),
    ...(await commandsIn(io, user, "", "user")),
    ...(await pluginsOf(io, home, project)),
    ...BUILT_IN.map((c) => ({ ...c, source: "built-in" })),
  ];
  const seen = new Set();
  return found.filter((c) => !seen.has(c.name) && seen.add(c.name));
}

export function menuQuery(text) {
  const typed = /^\/([^\s/]*)$/.exec(String(text ?? ""));
  return typed ? typed[1] : null;
}

const namesOf = (c) => [c.name, ...(c.aliases ?? [])].map((n) => n.toLowerCase());

export function matching(list, query) {
  const q = String(query ?? "").toLowerCase();
  const rank = (c) => {
    const names = namesOf(c);
    if (names.includes(q)) return 0;
    if (names.some((n) => n.startsWith(q))) return 1;
    if (names.some((n) => n.split(/[:-]/).some((part) => part.startsWith(q)))) return 2;
    return names.some((n) => n.includes(q)) ? 3 : -1;
  };
  return (Array.isArray(list) ? list : [])
    .map((c) => [rank(c), c])
    .filter(([r]) => r >= 0)
    .sort(([a, x], [b, y]) => a - b || x.name.localeCompare(y.name))
    .map(([, c]) => c);
}

export function menuShown(count, at, rows = MENU_ROWS) {
  const start = Math.max(0, at - rows + 1);
  return { start, end: Math.min(count, start + rows) };
}

export function menuOf(text, list) {
  const typed = /^\/([^\s/]+)$/.exec(String(text ?? "").trim());
  if (!typed) return null;
  const name = typed[1].toLowerCase();
  const found = (Array.isArray(list) ? list : []).find((c) => c.menu === true && namesOf(c).includes(name));
  return found ? found.name : null;
}

export const isCommand = (text) => /^(!|\/[^\s/]+(\s|$))/.test(String(text ?? ""));

const sessionEntry = (entry) => {
  if (!record(entry) || typeof entry.name !== "string" || !/^[^\s/]+$/.test(entry.name)) return null;
  const aliases = Array.isArray(entry.aliases) ? entry.aliases.filter((alias) => typeof alias === "string" && /^[^\s/]+$/.test(alias)) : [];
  return { name: entry.name, description: describe(entry), ...(aliases.length ? { aliases } : {}) };
};

const builtInEntry = ({ name, aliases, description, ends }) => ({ name, ...(aliases ? { aliases } : {}), description, ...(ends ? {} : { unsupported: true }) });

export function sessionList(commands) {
  if (!Array.isArray(commands)) return null;
  const seen = new Set();
  const own = commands.map(sessionEntry).filter((entry) => entry && !seen.has(entry.name) && seen.add(entry.name));
  const known = new Set(own.flatMap(namesOf));
  const builtIns = BUILT_IN.filter((entry) => !namesOf(entry).some((name) => known.has(name))).map(builtInEntry);
  return [...own, ...builtIns];
}

export const STARTING_LIST = BUILT_IN.filter((entry) => !entry.chat).map(builtInEntry);

export const provisionalList = (list) => list.map((entry) => (entry.source === "built-in" && !entry.chat ? builtInEntry(entry) : { ...entry, provisional: true }));

export function sessionCommands() {
  let list = null;
  let changed = false;
  return {
    init: (file) => {
      if (!changed) list = sessionList(record(file)?.commands) ?? list;
    },
    changed: (message) => {
      const next = sessionList(record(message)?.commands);
      if (!next) return;
      list = next;
      changed = true;
    },
    reset: () => {
      list = null;
      changed = false;
    },
    list: () => list,
  };
}

export const isCommandsChanged = (message) => record(message)?.type === "system" && message.subtype === "commands_changed";

export function endsSession(text) {
  const typed = /^\/([^\s/]+)(\s|$)/.exec(String(text ?? ""));
  return Boolean(typed) && BUILT_IN.some((entry) => entry.ends && namesOf(entry).includes(typed[1].toLowerCase()));
}

export function unsupportedOf(text, list) {
  const typed = /^\/([^\s/]+)(\s|$)/.exec(String(text ?? ""));
  if (!typed) return null;
  const name = typed[1].toLowerCase();
  const found = (Array.isArray(list) ? list : []).find((entry) => namesOf(entry).includes(name));
  return found?.unsupported ? found.name : null;
}
