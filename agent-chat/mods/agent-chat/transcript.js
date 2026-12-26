export const WINDOW_ROWS = 300;
export const WINDOW_BYTES = 2 * 1024 * 1024;
export const SEEN_LIMIT = 4000;
const SUMMARY_LENGTH = 120;
const PEER_TAGS = ["<agent-message", "<cross-session-message"];
const NOTICE = "<task-notification";
const NOT_TYPED = [NOTICE, "<scheduled-task", "<ci-monitor-event>", "<system-reminder", ...PEER_TAGS];
const typedText = (text) => Boolean(text?.trim()) && !NOT_TYPED.some((open) => text.trimStart().startsWith(open));
const firstLine = (text) => text.replace(/\[Image #\d+\]/g, "").trim().split("\n")[0].trim();
const OUTPUT_TAGS = ["local-command-stdout", "local-command-stderr", "bash-stdout", "bash-stderr"];
const NO_OUTPUT = ["(no content)", "(Bash completed with no output)"];
const WRAPPERS = /(\n?)<pasted_content id="([^"]*)">\n?([\s\S]*?)\n?<\/pasted_content(?: id="\2")?>|(\n*)<artifact-content-authored-by-others\/>(\n*)|<(hc|ci-monitor-event|comment-anchor-context|persisted-output)\b[^>]*>\n?([\s\S]*?)\n?<\/\6>/g;
const PASTES = /<pasted_content id="([^"]*)">[\s\S]*?<\/pasted_content(?: id="\1")?>/g;
const HIDDEN = "<(system-reminder|system-update|artifact-view-context)\\b[^>]*>(?:(?!<\\1\\b)[\\s\\S])*?<\\/\\1>";
const LEADING = new RegExp(`^${HIDDEN}`);
const TRAILING = new RegExp(`${HIDDEN}$`);
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;
const SCHEDULED = /^<scheduled-task\b([^>]*)>([\s\S]*)<\/scheduled-task>$/;

function bare(text) {
  let rest = text.trim();
  for (let last = null; last !== rest;) {
    last = rest;
    rest = rest.replace(LEADING, "").replace(TRAILING, "").trim();
  }
  return rest;
}

const PUNCTUATION = /[!-/:-@[-`{-~]/g;
const SPACE = "&nbsp;";

function literal(content) {
  return content.split("\n").map((line) => {
    const lead = /^[ \t]*/.exec(line)[0];
    const pad = [...lead].map((space) => SPACE.repeat(space === "\t" ? 4 : 1)).join("");
    return pad + line.slice(lead.length).replace(PUNCTUATION, "\\$&") || SPACE;
  }).join("\\\n");
}

const ENDS_BLOCK = /^ {0,3}(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|([-*_])(?: *\1){2,} *$)/;
const NO_BREAK = /^(?: {4}|\t)|\\$/;
const UNDERLINE = /^ {0,3}(?:=+|-+) *$/;
const STARTS_BLOCK = /^ {0,3}(?:#{1,6}(?:\s|$)|`{3,}|~{3,}|>|[-*+]\s+\S|1[.)]\s+\S|<|([-*_])(?: *\1){2,} *$)/;

function pastedText(content, lead, before, after, shown) {
  if (!shown) return lead + content;
  const typed = before.replace(PASTES, "");
  if (typed.split("\n").filter((line) => FENCE_LINE.test(line)).length % 2) return lead + content;
  const above = before.slice(before.lastIndexOf("\n") + 1);
  const next = after.startsWith("\n") ? after.slice(1).split("\n")[0] : "";
  const head = lead && above.trim() && !ENDS_BLOCK.test(above) && !NO_BREAK.test(above) ? "\\\n" : lead;
  const tail = UNDERLINE.test(next) ? "\n" : next.trim() && !next.startsWith("<pasted_content ") && !STARTS_BLOCK.test(next) ? "\\" : "";
  return head + literal(content) + tail;
}

function unwrap(text, shown = true) {
  return bare(text).replace(WRAPPERS, (match, lead, id, pasted, above, below, open, inner, at, whole) => {
    if (pasted !== undefined) return pastedText(pasted, lead, whole.slice(0, at), whole.slice(at + match.length), shown);
    if (above !== undefined) return "\n".repeat(Math.min(2, Math.max(above.length, below.length)));
    return inner;
  }).trim();
}
const MEDIA = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const ranOutcome = (outcome) => (!isObject(outcome) ? {} : {
  ...(outcome.status === "done" || outcome.status === "error" ? { status: outcome.status } : {}),
  ...(Number.isInteger(outcome.code) ? { code: outcome.code } : {}),
  ...(Number.isFinite(outcome.took) && outcome.took >= 0 ? { took: outcome.took } : {}),
});
const asText = (value) => (typeof value === "string" ? value : "");
const asList = (value) => (Array.isArray(value) ? value : []);
const USAGE = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"];
const MAX_DEPTH = 4;
const routine = (hook) => (hook.type === "hook_success" && hook.exitCode === 0) || hook.type === "hook_additional_context" || (hook.type === "hook_permission_decision" && hook.decision === "allow");
const usageTotal = (usage) => USAGE.reduce((sum, key) => sum + (Number.isFinite(usage[key]) ? usage[key] : 0), 0);

export function oneLine(value) {
  const line = asText(value).split("\n").map((part) => part.trim()).find(Boolean) ?? "";
  const flat = line.replace(/\s+/g, " ");
  return flat.length > SUMMARY_LENGTH ? `${flat.slice(0, SUMMARY_LENGTH - 1)}…` : flat;
}

function blocksText(content, images = null) {
  if (typeof content === "string") return content;
  return asList(content)
    .map((block) => {
      if (!isObject(block)) return "";
      if (block.type !== "image") return asText(block.text);
      const picture = images ? pictureOf(block) : null;
      if (!picture) return "[image]";
      images.push(picture);
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function pictureOf(block) {
  const source = isObject(block.source) ? block.source : {};
  return source.type === "base64" && MEDIA.includes(source.media_type) && typeof source.data === "string" && source.data ? { media: source.media_type, data: source.data } : null;
}

const cwdOf = (context) => (typeof context.entry.cwd === "string" && context.entry.cwd ? { cwd: context.entry.cwd } : {});

const ESCAPES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

function terminalText(text) {
  return text.split("\n").map((line) => line.replace(/\r+$/, "").split("\r").pop().replace(ESCAPES, "")).join("\n").trim();
}

function tag(source, name) {
  const open = source.indexOf(`<${name}>`);
  const close = source.lastIndexOf(`</${name}>`);
  return open === -1 || close < open ? "" : source.slice(open + name.length + 2, close).trim();
}

function said(plain) {
  const command = /^<command-(name|message)>/.test(plain) ? tag(plain, "command-name") : "";
  const shell = plain.startsWith("<bash-input>") ? tag(plain, "bash-input") : "";
  const task = SCHEDULED.exec(plain);
  return command ? [command, tag(plain, "command-args")].filter(Boolean).join(" ") : shell ? `! ${shell}` : task ? task[2].trim() : plain;
}

const PROMPT_CUT = 200;
const WRAPPER_NAMES = ["agent-message", "artifact-content-authored-by-others", "artifact-view-context", "bash-input", "bash-stderr", "bash-stdout", "ci-monitor-event", "command-args", "command-message", "command-name", "comment-anchor-context", "cross-session-message", "hc", "local-command-caveat", "local-command-stderr", "local-command-stdout", "pasted_content", "persisted-output", "scheduled-task", "system-reminder", "system-update", "task-notification"];
const WRAPPER_TAGS = new RegExp(`</?(?:${WRAPPER_NAMES.join("|")})(?:[\\s/][^<>]*)?>`, "g");
const CUT_TAG = /<\/?([\w-]*)([\s/][^<>]*)?$/;

const cutWrapper = (text) => text.replace(CUT_TAG, (match, name, rest) => (WRAPPER_NAMES.some((wrapper) => (rest ? wrapper === name : wrapper.startsWith(name))) ? "" : match));

export function promptTitle(prompt) {
  const text = said(unwrap(asText(prompt), false)).replace(WRAPPER_TAGS, " ");
  return ([...asText(prompt)].length >= PROMPT_CUT ? cutWrapper(text) : text).replace(/\s+/g, " ").trim();
}

function inputLine(input) {
  for (const key of ["description", "command", "file_path", "pattern", "path", "url", "query", "skill", "prompt"]) {
    const line = oneLine(input[key]);
    if (line) return line;
  }
  return oneLine(Object.values(input).find((value) => typeof value === "string"));
}

function questions(input) {
  return asList(input.questions).filter(isObject).map((question) => ({
    question: asText(question.question),
    header: asText(question.header),
    multiSelect: question.multiSelect === true,
    options: asList(question.options).filter(isObject).map((option) => ({
      label: asText(option.label),
      description: asText(option.description),
      ...(typeof option.preview === "string" ? { preview: option.preview } : {}),
    })),
  }));
}

function answers(value) {
  if (!isObject(value)) return null;
  return Object.fromEntries(Object.entries(value).filter(([, answer]) => typeof answer === "string"));
}

function questionDetail(item) {
  return item.questions
    .map((question) => [
      question.header ? `${question.header}: ${question.question}` : question.question,
      ...question.options.map((option) => `- ${option.label}${option.description ? `: ${option.description}` : ""}`),
      ...(typeof item.answers?.[question.question] === "string" ? [`Answer: ${item.answers[question.question]}`] : []),
    ].join("\n"))
    .concat((item.status === "declined" || !item.answers) && item.result ? [item.result] : [])
    .join("\n\n");
}

function unwrapPeer(source) {
  const open = source.indexOf(">");
  const close = source.lastIndexOf("</");
  return open === -1 || close <= open ? source : source.slice(open + 1, close).trim();
}

function peerSender(source) {
  return /\bfrom-name="([^"]*)"/.exec(source)?.[1] ?? /\bfrom="([^"]*)"/.exec(source)?.[1] ?? "";
}

function utf8Length(text) {
  let size = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    size += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return size;
}

function measure(value, count) {
  if (typeof value === "string") return count(value);
  if (value === null || typeof value !== "object") return 0;
  return Object.entries(value).reduce((sum, [key, field]) => sum + (key === "transcript" ? 0 : measure(field, count)), 0);
}

export function createReader({ rows = Infinity, bytes = Infinity, remembered = Infinity } = {}) {
  const clean = (text, shown = true) => unwrap(text, shown);
  const buffers = new Map();
  const seen = new Set();
  let applying = null;
  const joined = new WeakMap();
  const main = [];
  const agents = new Map();
  const parents = new Map();
  const calls = new Map();
  const owners = new Map();
  const linked = new Map();
  const stats = new Map();
  const lead = { started: null, last: null, tokens: null, woke: null };
  const metas = new Map();
  const resumes = new Map();
  const early = new Map();
  const gone = new Set();
  const restarts = new Map();
  const queue = [];
  const released = [];
  let ran = null;
  let stopped = 0;
  let asleep = true;
  let lineCount = 0;
  const sizes = new WeakMap();

  function bytesOf(item) {
    const chars = measure(item, (text) => text.length);
    const known = sizes.get(item);
    if (known?.chars === chars) return known.bytes;
    const size = { chars, bytes: measure(item, utf8Length) };
    sizes.set(item, size);
    return size.bytes;
  }

  function weigh(list) {
    return list.reduce((sum, item) => {
      const nested = Array.isArray(item.transcript) ? weigh(item.transcript) : { rows: 0, bytes: 0 };
      return { rows: sum.rows + 1 + nested.rows, bytes: sum.bytes + bytesOf(item) + nested.bytes };
    }, { rows: 0, bytes: 0 });
  }

  function cut(list) {
    let { rows: count, bytes: total } = weigh(list);
    let dropped = 0;
    while (list.length > 1 && (count > rows || total > bytes)) {
      const [oldest] = list.splice(0, 1);
      const weight = weigh([oldest]);
      count -= weight.rows;
      total -= weight.bytes;
      dropped += 1;
      forget(oldest);
    }
    return dropped;
  }

  function forget(item) {
    if (calls.get(item.id) === item) for (const map of [calls, owners, early]) map.delete(item.id);
    for (const [key, agent] of resumes) if (key === item.id || agent === item) resumes.delete(key);
    if (item.kind === "agent" && item.agentId && linked.get(item.agentId) === item) drop(item.agentId);
  }

  function drop(agentId) {
    const item = linked.get(agentId);
    if (item) item.transcript = [];
    for (const map of [linked, parents, stats, metas, restarts]) map.delete(agentId);
    for (const step of agents.get(agentId) ?? []) forget(step);
    agents.delete(agentId);
    gone.add(agentId);
    cap(gone);
  }

  function trim() {
    if (rows === Infinity && bytes === Infinity) return;
    for (const list of agents.values()) cut(list);
    stopped = Math.max(0, stopped - cut(main));
  }

  function cap(store) {
    for (const key of store.keys()) {
      if (store.size <= remembered) break;
      store.delete(key);
    }
  }

  const stream = (agentId) => {
    if (!agents.has(agentId)) agents.set(agentId, []);
    return agents.get(agentId);
  };

  function add(context, index, kind, display, summary, detail, extra = {}) {
    const id = extra.id || `${context.uuid || `line-${context.line}`}:${index}`;
    const had = context.again ? context.list.find((item) => item.id === id) : null;
    if (had) return had;
    const item = {
      ...extra,
      id,
      kind,
      display: context.agentId === null ? display : "folded",
      summary: oneLine(summary) || kind,
      detail,
      timestamp: context.timestamp,
    };
    context.list.push(item);
    if (context.agentId === null) ran = null;
    return item;
  }

  function assistantText(context, index, value) {
    if (!value.trim()) return;
    if (context.entry.isApiErrorMessage === true) add(context, index, "error", "expanded", value, value);
    else add(context, index, "reply", "expanded", value, value, cwdOf(context));
  }

  function toolCall(context, index, block) {
    const id = asText(block.id);
    const name = asText(block.name) || "tool";
    const input = isObject(block.input) ? block.input : {};
    const base = { id, name, status: "running", result: null, input };
    let item;
    if (name === "AskUserQuestion") {
      item = add(context, index, "question", "expanded", "", "", { ...base, status: "open", questions: questions(input), answers: null });
      item.summary = oneLine(item.questions[0]?.question) || "Question";
      item.detail = questionDetail(item);
    } else if (name === "Agent" || name === "Task") {
      const type = asText(input.subagent_type);
      const description = asText(input.description);
      item = add(context, index, "agent", "folded", `Agent${type ? ` (${type})` : ""}: ${description || oneLine(input.prompt)}`, "", {
        ...base, agentType: type, description, prompt: asText(input.prompt), agentId: null, transcript: [], run: id,
      });
    } else if (name === "SendMessage") {
      const to = asText(input.to) || asText(input.recipient);
      const text = asText(input.message) || asText(input.content);
      item = add(context, index, "message", "folded", `Message to ${to || "agent"}: ${asText(input.summary) || oneLine(text)}`, "", {
        ...base, direction: "out", peer: to, text,
      });
    } else {
      const line = inputLine(input);
      item = add(context, index, "tool", "folded", line ? `${name}: ${line}` : name, "", base);
    }
    if (!id) return;
    calls.set(id, item);
    owners.set(id, context.agentId);
  }

  function link(item, agentId, owner) {
    if (gone.has(agentId)) return;
    for (let at = owner; at !== null; at = parents.get(at) ?? null) if (at === agentId) return;
    parents.set(agentId, owner);
    linked.set(agentId, item);
    item.agentId = agentId;
    item.transcript = stream(agentId);
  }

  function toolResult(context, block) {
    const item = calls.get(asText(block.tool_use_id));
    if (!item) return;
    const meta = isObject(context.entry.toolUseResult) ? context.entry.toolUseResult : {};
    const failed = block.is_error === true;
    const images = [];
    item.result = blocksText(block.content, images);
    item.output = block.content;
    if (images.length) item.images = images;
    const decision = isObject(context.entry.permissionDecision) ? asText(context.entry.permissionDecision.decision) : "";
    if (decision) item.decision = decision;
    if (item.kind === "question") {
      item.answers = answers(meta.answers);
      item.status = failed ? "declined" : "answered";
      if (isObject(meta.annotations)) item.annotations = meta.annotations;
      item.detail = questionDetail(item);
      const at = Date.parse(context.timestamp ?? "");
      if (context.agentId === null && Number.isFinite(at)) lead.woke = Math.max(lead.woke ?? at, at);
      return;
    }
    if (item.kind === "message") {
      const agent = linked.get(asText(meta.resumedAgentId));
      if (agent) {
        Object.assign(agent, { status: "running", resumed: true, run: item.id });
        resumes.set(item.id, agent);
        const at = Date.parse(context.timestamp ?? "");
        if (Number.isFinite(at)) restarts.set(agent.agentId, at);
        ended(agent, item.id);
      }
    }
    if (item.kind === "agent" && asText(meta.agentId)) link(item, meta.agentId, context.agentId);
    const launched = item.kind === "agent" && (meta.isAsync === true || meta.status === "async_launched");
    item.status = failed ? "error" : launched ? "running" : "done";
    const took = Date.parse(context.timestamp ?? "") - Date.parse(item.timestamp ?? "");
    if (!launched && took >= 0) item.took = took;
    if (launched && !failed) {
      item.background = true;
      ended(item, item.id);
    }
  }

  function finish(item, status, result) {
    item.status = /^(completed|done|success)/i.test(status) ? "done" : "error";
    item.result = result;
  }

  function ended(item, call) {
    const note = early.get(call);
    if (!note) return;
    early.delete(call);
    finish(item, note.status, note.result);
  }

  function notification(context, index, source) {
    const status = tag(source, "status");
    const result = tag(source, "result");
    const summary = tag(source, "summary");
    const call = tag(source, "tool-use-id");
    const item = resumes.get(call) ?? calls.get(call);
    if (item?.kind === "agent") {
      if (call === item.run) finish(item, status, result || summary);
      return;
    }
    if (!item && call) {
      early.set(call, { status, result: result || summary });
      cap(early);
    }
    add(context, index, "notification", "folded", summary || "Background task finished", source, { status, result });
  }

  function userText(context, index, source, images = [], pasted = []) {
    const trimmed = source.trim();
    if (!trimmed && !images.length) return;
    const pics = images.length ? { images } : {};
    const origin = isObject(context.entry.origin) ? context.entry.origin : {};
    if (origin.kind === "task-notification" || trimmed.startsWith("<task-notification>")) return notification(context, index, trimmed);
    if (origin.kind === "peer" || PEER_TAGS.some((open) => trimmed.startsWith(open))) {
      const peer = asText(origin.name) || asText(origin.from) || peerSender(trimmed);
      const text = asText(origin.body) || unwrapPeer(trimmed);
      const agent = origin.handback === true ? linked.get(asText(origin.from)) : undefined;
      if (agent) Object.assign(agent, { status: "done", result: asText(origin.handbackReportText) || text });
      return add(context, index, "message", "folded", `Message from ${peer || "agent"}: ${oneLine(text)}`, text, { direction: "in", peer, text, ...pics });
    }
    if (trimmed.startsWith("<local-command-caveat>")) return;
    if (OUTPUT_TAGS.some((name) => trimmed.startsWith(`<${name}>`))) return commandOutput(context, index, trimmed, pics);
    if (trimmed.startsWith("[Request interrupted")) return add(context, index, "note", "folded", trimmed, trimmed, pics);
    const plain = clean(trimmed);
    if (!plain && !images.length) return;
    if (context.entry.isMeta === true) {
      const skill = images.length ? null : skillOf(context);
      if (!skill) return add(context, index, "note", "folded", plain, plain, pics);
      skill.loaded = plain;
      return;
    }
    const shell = plain.startsWith("<bash-input>");
    const command = shell ? tag(plain, "bash-input") : "";
    const task = SCHEDULED.exec(plain);
    const text = saidIn(plain, pasted);
    const key = saidIn(clean(trimmed, false), pasted);
    const name = task ? /\bname="([^"]*)"/.exec(task[1])?.[1] : "";
    const summary = task ? `Scheduled task${name ? `: ${name}` : ""}` : key || "Image";
    const item = add(context, index, "prompt", "expanded", summary, text, { ...pics, ...cwdOf(context), ...(command ? { command } : {}) });
    if (context.agentId === null) claim(item, key);
    if (context.agentId !== null || !(shell || /^<command-(name|message)>/.test(plain))) return;
    ran = item;
    if (OUTPUT_TAGS.some((name) => plain.includes(`<${name}>`))) commandOutput(context, index, plain);
  }

  function skillOf(context) {
    const unloaded = (item) => item?.kind === "tool" && item.name === "Skill" && item.status !== "error" && item.loaded === undefined;
    const source = asText(context.entry.sourceToolUseID);
    if (source) return unloaded(calls.get(source)) ? calls.get(source) : null;
    let oldest = null;
    for (let at = context.list.length - 1; at >= 0 && (context.list[at].kind === "tool" || context.list[at].kind === "thinking"); at -= 1) {
      if (unloaded(context.list[at])) oldest = context.list[at];
    }
    return oldest;
  }

  function saidIn(plain, pasted) {
    return pasted.reduce((rest, placeholder) => rest.replace(placeholder, ""), said(plain)).trim();
  }

  const outputOf = (source, names = OUTPUT_TAGS) => terminalText(clean(names.map((name) => tag(source, name)).filter(Boolean).join("\n")));

  function commandOutput(context, index, source, pics = {}) {
    if (context.agentId !== null || !ran) {
      const text = outputOf(source);
      return add(context, index, "note", "folded", `Command output: ${oneLine(text)}`, text, pics);
    }
    const join = (before, after) => [before, NO_OUTPUT.includes(after) ? "" : after].filter(Boolean).join("\n");
    const { text = "", error = "" } = ran.output ?? {};
    if (!context.again || joined.get(ran) !== context.uuid) {
      ran.output = { text: join(text, outputOf(source, ["local-command-stdout", "bash-stdout"])), error: join(error, outputOf(source, ["local-command-stderr", "bash-stderr"])), ...ranOutcome(context.outcome) };
      joined.set(ran, context.uuid);
    }
    if (/^<bash-(input|stdout|stderr)>/.test(source)) ran = null;
  }

  function claim(item, key) {
    const said = firstLine(key.replace(/^! /, ""));
    if (!said) return;
    const at = released.findIndex((waiting) => firstLine(clean(waiting.text, false)) === said);
    if (at !== -1) {
      item.was = queuedId(released[at]);
      released.splice(0, at + 1);
      return;
    }
    released.length = 0;
    for (let i = queue.length - 1; i >= 0; i -= 1) if (typedText(queue[i].text)) queue.splice(i, 1);
  }

  function userEntry(context) {
    const content = context.entry.message.content;
    if (context.entry.isCompactSummary === true) {
      const text = blocksText(content);
      return add(context, 0, "compaction", "folded", "Conversation compacted", text);
    }
    if (typeof content === "string") return userText(context, 0, content);
    const text = [];
    const images = [];
    const pasted = [];
    const ids = asList(context.entry.imagePasteIds);
    let seen = 0;
    asList(content).forEach((block, index) => {
      if (!isObject(block)) return;
      if (block.type === "tool_result") toolResult(context, block);
      else if (block.type === "text" && asText(block.text).startsWith("[Request interrupted")) userText(context, index, block.text);
      else if (block.type === "text" || block.type === "image") {
        const kept = images.length;
        const part = blocksText([block], images);
        if (part) text.push(part);
        if (block.type !== "image") return;
        const id = ids[seen];
        seen += 1;
        if (images.length > kept && Number.isInteger(id)) pasted.push(`[Image #${id}]`);
      }
    });
    if (text.length || images.length) userText(context, "text", text.join("\n"), images, pasted);
  }

  function assistantEntry(context) {
    const content = context.entry.message.content;
    if (typeof content === "string") return assistantText(context, 0, content);
    asList(content).forEach((block, index) => {
      if (!isObject(block)) return;
      if (block.type === "text") assistantText(context, index, asText(block.text));
      else if (block.type === "thinking" || block.type === "redacted_thinking") {
        const thought = asText(block.thinking);
        if (thought.trim()) add(context, index, "thinking", "folded", `Thinking: ${oneLine(thought)}`, thought);
      } else if (block.type === "tool_use") toolCall(context, index, block);
    });
  }

  function hookEntry(context) {
    const hook = context.entry.attachment;
    const blocked = isObject(hook.blockingError) ? asText(hook.blockingError.blockingError) : asText(hook.blockingError);
    const output = [asText(hook.content) || asList(hook.content).filter((part) => typeof part === "string").join("\n"), blocked, asText(hook.stdout), asText(hook.stderr)]
      .filter(Boolean).join("\n");
    const record = { event: asText(hook.hookEvent), name: asText(hook.hookName), type: asText(hook.type), output, exitCode: typeof hook.exitCode === "number" ? hook.exitCode : null };
    const owner = calls.get(asText(hook.toolUseID));
    if (owner && !(context.again && owner.hooks?.some((had) => had.event === record.event && had.name === record.name && had.output === record.output))) (owner.hooks ??= []).push(record);
    if (!routine(hook)) add(context, 0, "hook", "folded", `Hook ${record.name || record.event || record.type}`, output, { ...record, raw: hook });
  }

  function queuedEntry(context) {
    const command = context.entry.attachment;
    const origin = isObject(command.origin) ? command.origin : {};
    const typed = origin.kind === "human" && command.commandMode === "prompt";
    if (typeof command.prompt !== "string" || (!typed && origin.kind !== "peer" && origin.kind !== "task-notification")) return;
    userText({ ...context, entry: { ...context.entry, origin, isMeta: !typed } }, 0, command.prompt);
  }

  function queueEntry(context) {
    const { operation, content } = context.entry;
    const text = typeof content === "string" ? content : null;
    if (operation === "enqueue") return context.again && queue.some((waiting) => waiting.line === context.line) ? undefined : queue.push({ text, line: context.line, timestamp: context.timestamp });
    const next = queue.findIndex((waiting) => !waiting.text?.trimStart().startsWith(NOTICE));
    let at = operation === "dequeue" ? Math.max(next, 0) : -1;
    if (operation === "remove") at = queue.findIndex((waiting) => waiting.text === text);
    if (operation === "remove" && at === -1) at = queue.findIndex((waiting) => waiting.text === null);
    const [gone] = at === -1 ? [] : queue.splice(at, 1);
    if (gone && typedText(gone.text)) released.push(gone);
  }

  const queuedId = (waiting) => `queued-${waiting.line}`;

  function queued() {
    return queue
      .filter(({ text }) => typedText(text) && clean(text))
      .map((waiting) => ({ id: queuedId(waiting), kind: "prompt", display: "expanded", summary: oneLine(clean(waiting.text, false)), detail: clean(waiting.text), timestamp: waiting.timestamp, queued: true }));
  }

  function tally(stat, context) {
    const at = Date.parse(context.timestamp ?? "");
    if (Number.isFinite(at)) Object.assign(stat, { started: Math.min(stat.started ?? at, at), last: Math.max(stat.last ?? at, at) });
    const usage = context.entry.type === "assistant" && isObject(context.entry.message) ? context.entry.message.usage : null;
    if (isObject(usage)) stat.tokens = usageTotal(usage);
    return stat;
  }

  function track(context) {
    if (context.agentId === null) return tally(lead, context);
    if (context.agentId) stats.set(context.agentId, tally(stats.get(context.agentId) ?? { started: null, last: null, tokens: null }, context));
  }

  function agentItem(agentId) {
    const call = calls.get(asText(metas.get(agentId)?.toolUseId));
    return linked.get(agentId) ?? (call?.kind === "agent" ? call : null);
  }

  function meta(agentId, value) {
    if (typeof agentId !== "string" || !agentId || !isObject(value) || gone.has(agentId)) return;
    metas.set(agentId, value);
    const item = agentItem(agentId);
    if (value.finished === true && item?.status === "running" && !item.resumed) item.status = "done";
  }

  function crew() {
    const ids = new Set([...metas.keys(), ...stats.keys(), ...linked.keys()]);
    return [...ids].map((agentId) => {
      const info = metas.get(agentId) ?? {};
      const item = agentItem(agentId);
      const stat = stats.get(agentId) ?? {};
      const steps = agents.get(agentId) ?? [];
      const launched = Date.parse(item?.timestamp ?? "");
      const first = stat.started ?? (Number.isFinite(launched) ? launched : null);
      const restart = restarts.get(agentId) ?? null;
      return {
        agentId,
        status: item ? item.status : !metas.has(agentId) ? "unknown" : info.finished === true ? "done" : "running",
        type: asText(info.agentType) || asText(item?.agentType),
        description: asText(info.description) || asText(item?.description),
        depth: Number.isInteger(info.spawnDepth) && info.spawnDepth > 0 ? Math.min(info.spawnDepth, MAX_DEPTH) : 1,
        started: restart !== null && (first === null || restart > first) ? restart : first,
        last: stat.last ?? null,
        tokens: stat.tokens ?? null,
        doing: steps.length ? steps[steps.length - 1].summary : "",
      };
    });
  }

  function systemEntry(context) {
    const entry = context.entry;
    if (entry.subtype === "stop_hook_summary") {
      const errors = asList(entry.hookErrors).filter((error) => typeof error === "string");
      if (errors.length) add(context, 0, "hook", "folded", `Stop hook error: ${oneLine(errors[0])}`, errors.join("\n\n"), { event: "Stop", name: "", type: "stop_hook_summary", output: errors.join("\n\n"), exitCode: null });
      return;
    }
    if (entry.subtype === "local_command" && OUTPUT_TAGS.some((name) => asText(entry.content).trimStart().startsWith(`<${name}>`))) return commandOutput(context, 0, asText(entry.content).trim());
    if (entry.subtype === "informational" || entry.subtype === "away_summary") {
      const text = asText(entry.content);
      if (text.trim()) add(context, 0, "note", "folded", text, text);
    }
  }

  function wakes(entry) {
    if (entry.type === "system") return entry.subtype === "turn_duration" || entry.subtype === "stop_hook_summary";
    if (entry.type !== "user" || !isObject(entry.message)) return false;
    const content = entry.message.content;
    return !Array.isArray(content) || !content.every((block) => isObject(block) && block.type === "tool_result");
  }

  function take(line) {
    const trimmed = line.trim();
    let entry = null;
    try {
      entry = trimmed ? JSON.parse(trimmed) : null;
    } catch {
      entry = null;
    }
    accept(entry);
  }

  function nest(agentId, call) {
    const item = calls.get(call);
    if (item?.kind === "agent" && item.agentId === null && !linked.has(agentId)) link(item, agentId, owners.get(call) ?? null);
  }

  function accept(entry, outcome = null) {
    const uuid = isObject(entry) ? asText(entry.uuid) : "";
    const again = uuid !== "" && applying?.uuid === uuid;
    if (!again) lineCount += 1;
    if (!isObject(entry)) return;
    if (uuid && seen.has(uuid)) return;
    if (uuid) applying = { uuid, line: lineCount };
    const done = () => {
      if (!uuid) return;
      seen.add(uuid);
      cap(seen);
      applying = null;
    };
    const sidechain = asText(entry.agentId) || (entry.isSidechain === true ? "" : null);
    if (sidechain && gone.has(sidechain)) return done();
    if (sidechain) nest(sidechain, asText(entry.parent_tool_use_id));
    if (sidechain === null && entry.type === "system" && wakes(entry)) {
      stopped = main.length;
      asleep = true;
    }
    if (sidechain === null && asleep && (entry.type === "user" || entry.type === "assistant")) {
      const at = Date.parse(asText(entry.timestamp));
      if (Number.isFinite(at)) [lead.woke, asleep] = [at, false];
    }
    const context = { entry, outcome, uuid, again, line: again ? applying.line : lineCount, timestamp: asText(entry.timestamp) || null, agentId: sidechain, list: sidechain === null ? main : stream(sidechain) };
    try {
      track(context);
      if ((entry.type === "user" || entry.type === "assistant") && isObject(entry.message)) (entry.type === "user" ? userEntry : assistantEntry)(context);
      else if (entry.type === "system") systemEntry(context);
      else if (entry.type === "attachment" && isObject(entry.attachment) && asText(entry.attachment.type).startsWith("hook_")) hookEntry(context);
      else if (entry.type === "attachment" && isObject(entry.attachment) && entry.attachment.type === "queued_command") queuedEntry(context);
      else if (entry.type === "queue-operation" && sidechain === null) queueEntry(context);
      done();
    } catch {
      return;
    } finally {
      trim();
    }
  }

  function push(chunk, source = "") {
    if (typeof chunk !== "string" || !chunk) return;
    const key = String(source);
    if (!buffers.has(key)) buffers.set(key, []);
    const parts = buffers.get(key);
    let start = 0;
    let failure = null;
    for (let at = chunk.indexOf("\n"); at !== -1; at = chunk.indexOf("\n", start)) {
      parts.push(chunk.slice(start, at));
      const line = parts.join("");
      parts.length = 0;
      start = at + 1;
      try {
        take(line);
      } catch (error) {
        failure ??= error;
      }
    }
    if (start < chunk.length) parts.push(chunk.slice(start));
    if (failure) throw failure;
  }

  function turns() {
    const result = [];
    main.forEach((item, at) => {
      const opens = item.kind === "prompt";
      if (opens || !result.length) result.push({ id: opens ? item.id : "start", prompt: opens ? item : null, items: [] });
      const turn = result[result.length - 1];
      turn.items.push(item);
      if (at < stopped) turn.stopped = turn.items.length;
    });
    for (const item of queued()) result.push({ id: item.id, prompt: item, items: [item] });
    return result;
  }

  return { push, accept, known: (uuid) => seen.has(uuid), drop, turns, meta, agents: crew, lead: () => ({ last: lead.last, tokens: lead.tokens, woke: lead.woke }) };
}
