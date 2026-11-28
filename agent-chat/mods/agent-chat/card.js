import { PROTOCOL, claudeIn, plainName } from "./panel.js";

export const BEAT_MS = 500;
export const SWEEP_MS = 60000;
export const STUCK_MS = 5000;
export const LOAD_MS = 1000;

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

export function readQuestion(doc, name, terminal) {
  if (!doc || typeof doc !== "object" || doc.protocol !== PROTOCOL || !plainName(doc.id) || name !== `${doc.id}.json`) return null;
  if (doc.terminal !== terminal || !isText(doc.session_id) || !doc.session_id) return null;
  if (!Number.isFinite(doc.asked_at)) return null;
  if (!Array.isArray(doc.questions) || doc.questions.length === 0) return null;
  const questions = doc.questions.map(questionOf);
  if (questions.some((q) => !q) || new Set(questions.map((q) => q.question)).size !== questions.length) return null;
  return { id: doc.id, terminal: doc.terminal, session_id: doc.session_id, asked_at: doc.asked_at, questions };
}

export const freshState = (card) => ({ cursor: 0, picks: card.questions.map(() => []), texts: card.questions.map(() => ""), sending: false, stopped: null });

export function stops(card) {
  const out = [];
  card.questions.forEach((q, at) => {
    q.options.forEach((_o, option) => out.push({ q: at, option }));
    out.push({ q: at, other: true });
  });
  out.push({ submit: true }, { cancel: true }, { back: true });
  return out;
}

export const stopOf = (card, match) => stops(card).findIndex((s) => s.q === match.q && s.option === match.option && Boolean(s.other) === Boolean(match.other) && Boolean(s.submit) === Boolean(match.submit) && Boolean(s.cancel) === Boolean(match.cancel) && Boolean(s.back) === Boolean(match.back));

const firstOf = (card, q) => stops(card).findIndex((s) => s.q === q);

export function answerOf(card, state) {
  const answers = {};
  for (const [at, q] of card.questions.entries()) {
    const labels = q.options.filter((_o, n) => state.picks[at].includes(n)).map((o) => o.label);
    const text = state.texts[at].trim() ? state.texts[at] : "";
    const value = q.multiSelect ? [...labels, text].filter(Boolean).join(", ") : text || labels[0] || "";
    if (!value.trim()) return null;
    answers[q.question] = value;
  }
  return answers;
}

const unanswered = (card, state) => card.questions.findIndex((q, at) => !answerOf({ questions: [q] }, { picks: [state.picks[at]], texts: [state.texts[at]] }));

function pick(card, state, q, option) {
  const picks = state.picks.map((list) => [...list]);
  const texts = [...state.texts];
  if (card.questions[q].multiSelect) {
    picks[q] = picks[q].includes(option) ? picks[q].filter((n) => n !== option) : [...picks[q], option];
  } else {
    picks[q] = [option];
    texts[q] = "";
  }
  return { ...state, picks, texts };
}

export function typed(card, state, q, text) {
  const texts = [...state.texts];
  texts[q] = text;
  const picks = state.picks.map((list) => [...list]);
  if (!card.questions[q].multiSelect && text.trim()) picks[q] = [];
  return { ...state, texts, picks };
}

export function after(card, q) {
  const next = firstOf(card, q + 1);
  return next === -1 ? stopOf(card, { submit: true }) : next;
}

export function cardStep(card, state, action) {
  const list = stops(card);
  const here = Math.max(0, Math.min(list.length - 1, state.cursor));
  const stop = list[here];
  const move = (cursor) => ({ state: { ...state, cursor: Math.max(0, Math.min(list.length - 1, cursor)) }, effect: null });
  if (state.sending) return { state, effect: null };
  switch (action) {
    case "next": return move(here + 1);
    case "prev": return move(here - 1);
    case "first": return move(0);
    case "last": return move(list.length - 1);
    case "feed": return { state, effect: "feed" };
    case "toggle":
    case "choose": {
      if (stop.other) return { state: { ...state, cursor: here }, effect: "type" };
      if (stop.back) return { state: { ...state, cursor: here }, effect: "back" };
      if (state.stopped && (stop.submit || stop.cancel)) return { state: { ...state, cursor: here }, effect: null };
      if (stop.cancel) return { state: { ...state, cursor: here }, effect: "cancel" };
      if (stop.submit) {
        const missing = unanswered(card, state);
        return missing === -1 ? { state: { ...state, cursor: here }, effect: "send" } : move(firstOf(card, missing));
      }
      const next = { ...pick(card, state, stop.q, stop.option), cursor: here };
      if (action === "choose" && !card.questions[stop.q].multiSelect) next.cursor = after(card, stop.q);
      return { state: next, effect: null };
    }
    default: return { state, effect: null };
  }
}

export function cardKey(event) {
  const mods = event?.modifiers ?? {};
  if (mods.control || mods.alt || mods.platform || mods.function || mods.shift) return null;
  return {
    down: "next", j: "next", up: "prev", k: "prev",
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

export const withoutCards = (list, cards) => list.filter((row) => row.item.kind !== "question" || !cards.some((card) => card.id === row.item.id));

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
