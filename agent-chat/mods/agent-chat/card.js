import { PROTOCOL, claudeIn, plainName } from "./panel.js";
import { attach, detach, withPaths } from "./attach.js";

export const BEAT_MS = 500;
export const SWEEP_MS = 60000;
export const STUCK_MS = 5000;
export const LOAD_MS = 1000;
export const READ_MS = 5000;

export const within = (work, ms, sleep, late) => Promise.race([work, sleep(ms).then(() => late)]);

const isText = (value) => typeof value === "string";

function optionOf(option) {
  if (!option || typeof option !== "object" || !isText(option.label) || !option.label) return null;
  if (option.description !== undefined && !isText(option.description)) return null;
  if (option.preview !== undefined && !isText(option.preview)) return null;
  return { label: option.label, description: option.description ?? "", ...(isText(option.preview) ? { preview: option.preview } : {}) };
}

function questionOf(question) {
  if (!question || typeof question !== "object" || !isText(question.question) || !question.question) return null;
  if (question.header !== undefined && !isText(question.header)) return null;
  if (!Array.isArray(question.options)) return null;
  const options = question.options.map(optionOf);
  if (options.some((option) => !option)) return null;
  return { question: question.question, header: question.header ?? "", multiSelect: question.multiSelect === true, options };
}

export function questionsOf(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const questions = list.map(questionOf);
  if (questions.some((q) => !q) || new Set(questions.map((q) => q.question)).size !== questions.length) return null;
  return questions;
}

export function readQuestion(doc, name, terminal) {
  if (!doc || typeof doc !== "object" || doc.protocol !== PROTOCOL || !plainName(doc.id) || name !== `${doc.id}.json`) return null;
  if (doc.terminal !== terminal || !isText(doc.session_id) || !doc.session_id) return null;
  if (!Number.isFinite(doc.asked_at)) return null;
  const questions = questionsOf(doc.questions);
  if (!questions) return null;
  return { id: doc.id, terminal: doc.terminal, session_id: doc.session_id, asked_at: doc.asked_at, questions };
}

export const freshState = (card) => ({ tab: 0, cursor: 0, picks: card.questions.map(() => []), texts: card.questions.map(() => ""), files: card.questions.map(() => []), sending: false, stopped: null });

export const tabbed = (card) => card.questions.length > 1;

const optionStops = (card, q) => card.questions[q].options.map((_o, option) => ({ q, option }));

export function stops(card, tab = 0, stopped = false) {
  if (card.unreadable) return [{ cancel: true }];
  const back = card.request_id ? [] : [{ back: true }];
  const send = stopped ? [] : [{ submit: true }];
  const ends = stopped ? back : [{ cancel: true }, ...back];
  if (!tabbed(card)) return [...optionStops(card, 0), { q: 0, other: true }, ...send, ...ends];
  if (tab >= card.questions.length) return [...send, ...ends];
  return [...optionStops(card, tab), { q: tab, other: true }, ...(card.questions[tab].multiSelect ? [{ q: tab, next: true }] : []), ...ends];
}

const KINDS = ["other", "next", "submit", "cancel", "back"];

export const stopOf = (card, match, tab = 0, stopped = false) => stops(card, tab, stopped).findIndex((s) => s.q === match.q && s.option === match.option && KINDS.every((kind) => Boolean(s[kind]) === Boolean(match[kind])));

export const ownText = (state, at) => withPaths(state.texts[at], state.files?.[at]);

export const withFiles = (card, state) => ({ ...state, texts: card.questions.map((_q, at) => ownText(state, at)), files: card.questions.map(() => []) });

export function answerOf(card, state) {
  const answers = {};
  for (const [at, q] of card.questions.entries()) {
    const value = answerFor(q, state.picks[at], ownText(state, at));
    if (!value) return null;
    answers[q.question] = value;
  }
  return answers;
}

export function answerFor(q, picks, text) {
  const labels = q.options.filter((_o, n) => picks.includes(n)).map((o) => o.label);
  const own = text.trim() ? text : "";
  const value = q.multiSelect ? [...labels, own].filter(Boolean).join(", ") : own || labels[0] || "";
  return value.trim() ? value : null;
}

export const answered = (card, state, at) => Boolean(answerFor(card.questions[at], state.picks[at], ownText(state, at)));

const unanswered = (card, state) => card.questions.findIndex((_q, at) => !answered(card, state, at));

export function unsentWhy(card, state) {
  const missing = unanswered(card, state);
  if (missing === -1) return null;
  const q = card.questions[missing];
  return tabbed(card) ? `Not sent: ${q.header || `Question ${missing + 1}`} has no answer yet.` : "Not sent: pick an option or type your own answer first.";
}

function pick(card, state, q, option) {
  const picks = state.picks.map((list) => [...list]);
  const texts = [...state.texts];
  const files = card.questions.map((_q, at) => [...(state.files?.[at] ?? [])]);
  if (card.questions[q].multiSelect) {
    picks[q] = picks[q].includes(option) ? picks[q].filter((n) => n !== option) : [...picks[q], option];
  } else {
    picks[q] = [option];
    texts[q] = "";
    files[q] = [];
  }
  return { ...state, picks, texts, files, note: null };
}

export function typed(card, state, q, text) {
  const texts = [...state.texts];
  texts[q] = text;
  const picks = state.picks.map((list) => [...list]);
  if (!card.questions[q].multiSelect && text.trim()) picks[q] = [];
  return { ...state, texts, picks, note: null };
}

export function attachTo(card, state, q, paths) {
  const list = attach(state.files?.[q], paths);
  if (!list) return null;
  const files = card.questions.map((_q, at) => (at === q ? list : [...(state.files?.[at] ?? [])]));
  const picks = state.picks.map((picked, at) => (at === q && !card.questions[q].multiSelect ? [] : [...picked]));
  return { ...state, files, picks, note: null };
}

export const detachFrom = (card, state, q, at) => ({ ...state, files: card.questions.map((_q, n) => (n === q ? detach(state.files?.[n], at) : [...(state.files?.[n] ?? [])])) });

export const toTab = (card, state, tab) => (tabbed(card) ? { ...state, tab: Math.max(0, Math.min(card.questions.length, tab)), cursor: 0 } : state);

export const after = (card, state, q) => (tabbed(card) ? toTab(card, state, q + 1) : { ...state, cursor: stops(card, 0, state.stopped).findIndex((s) => s.submit || s.back) });

export function cardStep(card, state, action) {
  const tab = state.tab ?? 0;
  const list = stops(card, tab, state.stopped);
  const here = Math.max(0, Math.min(list.length - 1, state.cursor));
  const stop = list[here];
  const move = (cursor) => ({ state: { ...state, cursor: Math.max(0, Math.min(list.length - 1, cursor)) }, effect: null });
  if (state.sending) return { state, effect: null };
  switch (action) {
    case "next": return move(here + 1);
    case "prev": return move(here - 1);
    case "first": return move(0);
    case "last": return move(list.length - 1);
    case "right": return { state: toTab(card, state, tab + 1), effect: null };
    case "left": return { state: toTab(card, state, tab - 1), effect: null };
    case "feed": return { state, effect: "feed" };
    case "toggle":
    case "choose": {
      const at = { ...state, cursor: here };
      if (stop.other) return { state: at, effect: "type" };
      if (stop.back) return { state: at, effect: "back" };
      if (stop.next) return { state: after(card, at, stop.q), effect: null };
      if (stop.cancel) return { state: at, effect: "cancel" };
      if (stop.submit) {
        const missing = unanswered(card, state);
        if (missing === -1) return { state: at, effect: "send" };
        return { state: { ...(tabbed(card) ? toTab(card, state, missing) : { ...state, cursor: 0 }), note: unsentWhy(card, state) }, effect: null };
      }
      const next = { ...pick(card, state, stop.q, stop.option), cursor: here };
      return { state: action === "choose" && !card.questions[stop.q].multiSelect ? after(card, next, stop.q) : next, effect: null };
    }
    default: return { state, effect: null };
  }
}

export function cardKey(event) {
  const mods = event?.modifiers ?? {};
  if (mods.control || mods.alt || mods.platform || mods.function || mods.shift) return null;
  return {
    down: "next", j: "next", up: "prev", k: "prev",
    left: "left", right: "right",
    home: "first", end: "last",
    space: "toggle", enter: "choose",
    escape: "feed", tab: "feed",
  }[event?.key] ?? null;
}

export function settled(turns, id) {
  const visit = (items) => {
    for (const item of Array.isArray(items) ? items : []) {
      if (item?.kind === "question" && item.id === id && item.status !== "open") return item;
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

export function orphaned(doc, terminals, session) {
  if (!doc || typeof doc !== "object" || !plainName(doc.terminal) || !Array.isArray(terminals) || terminals.length === 0) return false;
  if (!claudeIn(terminals, doc.terminal)) return true;
  if (session?.protocol !== PROTOCOL || session.terminal !== doc.terminal || typeof session.session_id !== "string" || !session.session_id) return false;
  return doc.session_id !== session.session_id;
}

export const withoutCards = (list, cards) => list.filter((row) => row.item.kind !== "question" || !cards.some((card) => card.id === row.item.id || card.tool_use_id === row.item.id));

export const listed = (cards, drawn, win) => cards.filter((card) => win?.visible === false || drawn.has(card.id)).map((card) => card.id);

export function alertFor(card, agents, win) {
  const agent = (Array.isArray(agents) ? agents : []).find((a) => a?.address === card.terminal);
  if (agent?.status === "blocked") return { sound: false, toast: false };
  return { sound: true, toast: !(win?.visible && win?.active) };
}

export const BEAT_PROTOCOL = 2;

export const beatDoc = (terminal, showing, at) => ({ protocol: BEAT_PROTOCOL, terminal, at, showing: [...showing] });

function activeTab(spaces) {
  const space = (Array.isArray(spaces) ? spaces : []).find((s) => s?.active);
  return (Array.isArray(space?.tabs) ? space.tabs : []).find((t) => t?.active) ?? null;
}

const listOf = (panes) => (Array.isArray(panes) ? panes : []).filter((p) => p && typeof p === "object");

export const PANES_KEY = "agent-chat.panes";

const chatIds = (panes) => new Set(listOf(panes).filter((p) => p.mod === "agent-chat").map((p) => p.pane));

export function paneRecord(value, panes) {
  const live = chatIds(panes);
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [terminal, list] of Object.entries(value)) {
    const kept = (Array.isArray(list) ? list : []).filter((pane) => typeof pane === "string" && live.has(pane));
    if (plainName(terminal) && kept.length) out[terminal] = [...new Set(kept)];
  }
  return out;
}

export function remember(value, panes, terminal, pane) {
  const record = paneRecord(value, panes);
  if (!plainName(terminal) || !chatIds(panes).has(pane)) return record;
  for (const key of Object.keys(record)) {
    record[key] = record[key].filter((p) => p !== pane);
    if (!record[key].length) delete record[key];
  }
  record[terminal] = [...(record[terminal] ?? []), pane];
  return record;
}

export const foreign = (record, terminal, pane) => Object.entries(record).some(([key, list]) => key !== terminal && list.includes(pane));

export function ownPane(panes, terminal, value) {
  const record = paneRecord(value, panes);
  const mine = record[terminal] ?? [];
  if (mine.length) return mine.length === 1 ? mine[0] : null;
  const chats = [...chatIds(panes)].filter((pane) => !foreign(record, terminal, pane));
  return chats.length === 1 && chatIds(panes).size === 1 ? chats[0] : null;
}

export function tabPane(panes, tab) {
  const inTab = listOf(panes).filter((p) => p.tab === tab);
  return (inTab.find((p) => p.focused && p.terminal) ?? inTab.find((p) => p.terminal) ?? inTab[0])?.pane ?? null;
}

export const newChatPane = (before, after) => {
  const old = chatIds(before);
  const added = [...chatIds(after)].filter((pane) => !old.has(pane));
  return added.length === 1 ? added[0] : null;
};

export function chatPane(panes, pane) {
  const me = listOf(panes).find((p) => p.pane === pane);
  return me?.mod === "agent-chat" ? pane : null;
}

export function hiddenWhy(panes, spaces, pane) {
  const tab = activeTab(spaces);
  const list = listOf(panes);
  const me = list.find((p) => p.pane === pane);
  if (!pane || me?.mod !== "agent-chat") return "pane unknown";
  if (!tab || me.tab !== tab.id) return "tab hidden";
  const zoomed = list.find((p) => p.tab === tab.id && p.zoomed);
  return zoomed && zoomed.pane !== pane ? "other pane zoomed" : null;
}

export const paneShown = (panes, spaces, pane) => !hiddenWhy(panes, spaces, pane);

export const NOTES_MAX = 100;

export function noted(text, terminal, entry) {
  let doc = null;
  try { doc = JSON.parse(text ?? "null"); } catch {}
  const entries = Array.isArray(doc?.entries) ? doc.entries.filter((e) => e && typeof e === "object") : [];
  return { protocol: PROTOCOL, terminal, entries: [...entries, entry].slice(-NOTES_MAX) };
}

export function questionsTouched(changed, bridge, folder = "questions") {
  if (!Array.isArray(changed)) return true;
  const dir = `${bridge}/${folder}`;
  return changed.some((path) => path === dir || path.startsWith(`${dir}/`) || dir.startsWith(`${path}/`));
}

export const panelId = (now, random) => `${now.toString(36)}-${Math.floor(random * 2 ** 32).toString(36)}`;

export const LATEST_KEY = "agent-chat.latest";

export function latestAsk(value, pane) {
  return pane && value?.pane === pane && Number.isFinite(value.at) ? value.at : null;
}

export function toTerminal(panes, terminal, pane) {
  const list = listOf(panes);
  const me = list.find((p) => p.pane === pane);
  const shown = me?.zoomed ? list.find((p) => p.tab === me.tab && p.terminal === terminal && !p.mod) : null;
  return shown ? ["pane.zoom", { pane: shown.pane }] : ["pane.focus", { terminal }];
}

export function zoomedIn(panes, pane) {
  const me = listOf(panes).find((p) => p.pane === pane);
  return Boolean(me?.mod === "agent-chat" && me.zoomed && me.focused);
}
