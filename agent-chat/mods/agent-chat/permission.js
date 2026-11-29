import { PROTOCOL, plainName } from "./panel.js";
import { CONFIRM_MS, POLL_MS, WAIT_MS, call } from "./dialog.js";

const RULE = "─".repeat(20);
const ROW = /^\s{0,2}(❯|\s)\s(\d+)\.\s(.*)$/u;
const MAX_ROWS = 9;
export const AMEND = { yes: "Yes, and tell Claude what to do next", no: "No, and tell Claude what to do differently" };
const AMENDED = /, and tell Claude what to do (next|differently)$/u;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const squash = (text) => String(text ?? "").replace(/[\s│]+/gu, "");

export function readPermission(doc, name, terminal) {
  if (!isObject(doc) || doc.protocol !== PROTOCOL || !plainName(doc.id) || name !== `${doc.id}.json`) return null;
  if (doc.terminal !== terminal || typeof doc.session_id !== "string" || !doc.session_id || !Number.isFinite(doc.asked_at)) return null;
  if (typeof doc.tool_name !== "string" || !doc.tool_name || doc.tool_name === "AskUserQuestion" || !isObject(doc.tool_input)) return null;
  if (doc.agent_id !== undefined && doc.agent_id !== null && !plainName(doc.agent_id)) return null;
  return {
    kind: "permission",
    id: doc.id,
    terminal: doc.terminal,
    session_id: doc.session_id,
    asked_at: doc.asked_at,
    agent_id: doc.agent_id ?? null,
    agent_type: typeof doc.agent_type === "string" ? doc.agent_type : "",
    tool_name: doc.tool_name,
    tool_input: doc.tool_input,
  };
}

const pathOf = (input) => (typeof input.file_path === "string" && input.file_path ? input.file_path : null);

export function headline(tool, input) {
  if (!isObject(input)) return null;
  if (tool === "Bash" && typeof input.command === "string") {
    const command = input.command.split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
    return command ? `approve Bash: ${command}` : null;
  }
  if (tool === "Write" && pathOf(input)) return `approve Write: ${pathOf(input)}`;
  if (tool === "Edit" && pathOf(input)) return `approve Update: ${pathOf(input)}`;
  const mcp = /^mcp__(.+?)__(.+)$/u.exec(tool ?? "");
  return mcp ? `approve ${mcp[1]} - ${mcp[2]} (MCP)` : null;
}

function inputShown(tool, input, body) {
  if (tool === "Bash") return squash(body).includes(squash(input.command));
  if (tool === "Write" || tool === "Edit") return body.includes(pathOf(input).split("/").pop());
  return Object.entries(input).every(([key, value]) => squash(body).includes(squash(`${key}: ${JSON.stringify(value)}`)));
}

export function callText(card) {
  const input = card.tool_input;
  if (typeof input.command === "string") return input.command;
  return pathOf(input) ?? JSON.stringify(input, null, 2).slice(0, 2000);
}

export function promptBlock(text) {
  const lines = String(text ?? "").split("\n").map((line) => line.trimEnd());
  let end = -1;
  lines.forEach((line, at) => { if (line.includes("Esc to cancel")) end = at; });
  if (end === -1) return null;
  let start = -1;
  for (let at = 0; at < end; at += 1) if (lines[at].startsWith(RULE)) start = at;
  return start === -1 ? null : lines.slice(start, end + 1);
}

function askAt(block) {
  let at = -1;
  block.forEach((line, n) => { if (line.includes("Do you want")) at = n; });
  return at;
}

export function rowsOf(block) {
  const at = askAt(block ?? []);
  if (at === -1) return [];
  const rows = [];
  let open = false;
  for (const line of block.slice(at + 1)) {
    const m = ROW.exec(line);
    if (m) {
      rows.push({ cursor: m[1] === "❯", n: Number(m[2]), label: m[3].trim() });
      open = true;
    } else if (!line.trim()) open = false;
    else if (open) rows[rows.length - 1].label += ` ${line.trim()}`;
  }
  return rows;
}

const askedBy = (block) => /·\s*from the (.+) agent\s*$/u.exec(block[1] ?? "")?.[1] ?? null;

export function blockedOn(card, got) {
  const want = headline(card.tool_name, card.tool_input);
  const status = got?.status;
  if (!want) return `the panel cannot check a ${card.tool_name} prompt`;
  if (!isObject(status) || status.state !== "blocked" || status.kind !== "permission") return "the terminal is not waiting on a permission prompt";
  return status.msg === want ? null : "the terminal is waiting on another prompt";
}

export function showsNow(card, got) {
  if (headline(card.tool_name, card.tool_input)) return !blockedOn(card, got);
  return isObject(got?.status) && got.status.state === "blocked" && got.status.kind === "permission";
}

export function promptOf(card, got, text) {
  const blocked = blockedOn(card, got);
  if (blocked) return { why: blocked };
  const block = promptBlock(text);
  if (!block) return { why: "the prompt is not on screen" };
  const ask = askAt(block);
  if (ask === -1) return { why: "the prompt on screen asks nothing" };
  if (!inputShown(card.tool_name, card.tool_input, block.slice(0, ask).join("\n"))) return { why: "the prompt on screen shows another call" };
  const from = askedBy(block);
  if (card.agent_id ? from === null || (card.agent_type && from !== card.agent_type) : from !== null) return { why: "the prompt on screen comes from another agent" };
  const rows = rowsOf(block);
  if (rows.length < 2 || rows.some((row, at) => row.n !== at + 1)) return { why: "the options on screen cannot be read" };
  if (rows.length > MAX_ROWS) return { why: "the prompt has more options than the keys can reach" };
  const cursor = rows.find((row) => row.cursor)?.n ?? 0;
  return { prompt: { rows: rows.map(({ n, label }) => ({ n, label })), amend: block[block.length - 1].includes("Tab to amend"), cursor, block } };
}

export function lasting(label) {
  if (/don['’]t ask again|always allow/iu.test(label)) return "Saves a permission rule, so Claude Code stops asking for this.";
  if (/\bswitch to\b/iu.test(label)) return /for this session/iu.test(label) ? "Changes the permission mode for the rest of this session." : "Changes the permission mode, so Claude Code stops asking for prompts like this.";
  return null;
}

export const freshPermission = () => ({ cursor: 0, seen: false, prompt: null, texts: { yes: "", no: "" }, sending: false, stopped: null, away: 0 });

export function permissionStops(prompt, stopped = false) {
  if (stopped) return [{ back: true }];
  const out = [];
  const last = prompt?.rows.length ?? 0;
  for (const row of prompt?.rows ?? []) {
    out.push({ row: row.n });
    if (prompt.amend && row.n === 1 && row.label === "Yes") out.push({ row: 1, amend: "yes" });
    if (prompt.amend && row.n === last && row.label === "No") out.push({ row: last, amend: "no" });
  }
  out.push({ back: true });
  return out;
}

export function permissionStep(state, action) {
  const list = permissionStops(state.prompt, state.stopped);
  const here = Math.max(0, Math.min(list.length - 1, state.cursor));
  const stop = list[here];
  const move = (cursor) => ({ state: { ...state, cursor: Math.max(0, Math.min(list.length - 1, cursor)) }, effect: null });
  const at = (effect) => ({ state: { ...state, cursor: here }, effect });
  if (state.sending) return { state, effect: null };
  switch (action) {
    case "next": return move(here + 1);
    case "prev": return move(here - 1);
    case "first": return move(0);
    case "last": return move(list.length - 1);
    case "feed": return { state, effect: "feed" };
    case "toggle":
    case "choose":
      if (stop.back) return at("back");
      return at(stop.amend ? "type" : "pick");
    default: return { state, effect: null };
  }
}

function textProblem(text) {
  if (!text.trim()) return "the note to Claude is empty";
  if (/[\r\n]/.test(text)) return "the note to Claude holds a line break";
  if (text.startsWith("-")) return "the note to Claude starts with a dash, which hc would read as an option";
  return null;
}

export function callItem(turns, id) {
  const visit = (items) => {
    for (const item of Array.isArray(items) ? items : []) {
      if (item?.id === id && item.kind !== "question") return item;
      const inner = item?.kind === "agent" ? visit(item.transcript) : null;
      if (inner) return inner;
    }
    return null;
  };
  for (const turn of Array.isArray(turns) ? turns : []) {
    const found = visit(turn?.items);
    if (found) return found;
  }
  return null;
}

export const callDone = (turns, id) => typeof callItem(turns, id)?.result === "string";

class Stop extends Error {}

const stop = (why) => { throw new Stop(why); };

export async function typePermission(io, terminal, card, shown, plan) {
  const text = plan.amend ? plan.text ?? "" : null;
  const problem = text === null ? null : textProblem(text);
  if (problem) return { ok: false, typed: false, why: problem };
  const label = shown?.rows.find((row) => row.n === plan.row)?.label;
  if (!label) return { ok: false, typed: false, why: "the card holds no such option" };
  const run = { turn: undefined, typed: false, seen: null };
  const screen = async () => (await call(io, ["read", terminal]))?.text ?? "";
  const holds = (got) => !blockedOn(card, got) && got.turn === run.turn;

  async function guard() {
    if (!io.alive()) stop("the panel closed");
    const barrier = await call(io, ["keys", terminal, "f12"]);
    if (!barrier) stop("the terminal refused a key");
    if (barrier.status !== "blocked" || barrier.turn !== run.turn) stop("the terminal moved on to another turn");
    const block = promptBlock(await screen());
    if (!block || block.join("\n") !== run.seen.join("\n")) stop("the prompt changed on screen");
    if (!holds(await call(io, ["get", terminal]))) stop("the terminal is no longer waiting on this prompt");
  }

  async function send(args, final) {
    await guard();
    if (!io.alive()) stop("the panel closed");
    const result = await call(io, args);
    run.typed = true;
    if (!result) stop("the terminal refused a key");
    if (!final && (result.status !== "blocked" || result.turn !== run.turn)) stop("a key went in after the prompt closed");
  }

  async function waitFor(test, why) {
    const end = io.now() + WAIT_MS;
    for (;;) {
      if (!io.alive()) stop("the panel closed");
      const block = promptBlock(await screen());
      if (block && test(rowsOf(block))) {
        run.seen = block;
        return;
      }
      if (io.now() >= end) stop(why);
      await io.sleep(POLL_MS);
    }
  }

  try {
    const got = await call(io, ["get", terminal]);
    const found = promptOf(card, got, await screen());
    if (found.why) stop(found.why);
    if (!Number.isFinite(got.turn)) stop("the terminal reports no turn");
    if (found.prompt.rows.map((row) => row.label).join("\n") !== shown.rows.map((row) => row.label).join("\n")) stop("the options on screen differ from the card");
    if (found.prompt.cursor !== 1) stop("the prompt's cursor has moved");
    if (found.prompt.rows.some((row) => AMENDED.test(row.label)) || (plan.amend && !found.prompt.amend)) stop("the prompt already holds a note to Claude");
    run.turn = got.turn;
    run.seen = found.prompt.block;
    if (!plan.amend) await send(["keys", terminal, String(plan.row)], true);
    else {
      for (let n = 2; n <= plan.row; n += 1) {
        await send(["keys", terminal, "down"], false);
        await waitFor((rows) => rows.some((row) => row.cursor && row.n === n), "the cursor did not move");
      }
      await send(["keys", terminal, "tab"], false);
      await waitFor((rows) => rows.some((row) => row.cursor && row.n === plan.row && row.label === AMEND[plan.amend]), "the prompt did not open the note to Claude");
      await send(["send", terminal, text, "--force"], true);
    }
  } catch (error) {
    return { ok: false, typed: run.typed, why: error instanceof Stop ? error.message : "the typing failed" };
  }

  const expected = plan.amend === "no" || (!plan.amend && /^No\b/u.test(label)) ? "reject" : "accept";
  const end = io.now() + CONFIRM_MS;
  for (;;) {
    const item = await io.call(card);
    if (item?.decision) return item.decision === expected ? { ok: true } : { ok: false, typed: true, why: "Claude received a different answer than the card's" };
    const got = await call(io, ["get", terminal]);
    if (got && !holds(got)) return { ok: true };
    if (io.now() >= end) return { ok: false, typed: true, why: "Claude did not confirm the answer in time" };
    await io.sleep(POLL_MS);
  }
}

export const AWAY_TICKS = 3;
export const SHOW_MS = 5000;

export function awayNow(card, state, got, now) {
  if (!isObject(got) || !isObject(got.status)) return false;
  const mine = !blockedOn(card, got);
  const blocked = got.status.state === "blocked";
  return state.prompt ? !mine : !blocked && now - card.asked_at > SHOW_MS;
}
