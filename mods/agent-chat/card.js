import { PROTOCOL, plainName } from "./panel.js";

export const BEAT_MS = 500;
export const SWEEP_MS = 60000;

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

export function readQuestion(doc, name, terminal, now) {
  if (!doc || typeof doc !== "object" || doc.protocol !== PROTOCOL || !plainName(doc.id) || name !== `${doc.id}.json`) return null;
  if (doc.terminal !== terminal || !isText(doc.session_id) || !doc.session_id) return null;
  if (!Number.isFinite(doc.asked_at) || !Number.isFinite(doc.expires_at) || doc.expires_at <= now) return null;
  if (!Array.isArray(doc.questions) || doc.questions.length === 0) return null;
  const questions = doc.questions.map(questionOf);
  if (questions.some((q) => !q) || new Set(questions.map((q) => q.question)).size !== questions.length) return null;
  return { id: doc.id, terminal: doc.terminal, session_id: doc.session_id, asked_at: doc.asked_at, questions };
}

export const freshState = (card) => ({ cursor: 0, picks: card.questions.map(() => []), texts: card.questions.map(() => ""), sending: false });

export function stops(card) {
  const out = [];
  card.questions.forEach((q, at) => {
    q.options.forEach((_o, option) => out.push({ q: at, option }));
    out.push({ q: at, other: true });
  });
  out.push({ submit: true }, { back: true });
  return out;
}

export const stopOf = (card, match) => stops(card).findIndex((s) => s.q === match.q && s.option === match.option && Boolean(s.other) === Boolean(match.other) && Boolean(s.submit) === Boolean(match.submit) && Boolean(s.back) === Boolean(match.back));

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

export const answerDoc = (card, answers) => ({ protocol: PROTOCOL, id: card.id, terminal: card.terminal, session_id: card.session_id, answers });

export const withoutCards = (list, cards) => list.filter((row) => row.item.kind !== "question" || !cards.some((card) => card.id === row.item.id));

export const listed = (cards, drawn, win) => cards.filter((card) => win?.visible === false || drawn.has(card.id)).map((card) => card.id);

export function alertFor(card, agents, win) {
  const agent = (Array.isArray(agents) ? agents : []).find((a) => a?.address === card.terminal);
  if (agent?.status === "blocked") return { sound: false, toast: false };
  return { sound: true, toast: !(win?.visible && win?.active) };
}

export const beatDoc = (terminal, showing, at) => ({ protocol: PROTOCOL, terminal, at, showing: [...showing] });

function activeTab(spaces) {
  const space = (Array.isArray(spaces) ? spaces : []).find((s) => s?.active);
  return (Array.isArray(space?.tabs) ? space.tabs : []).find((t) => t?.active) ?? null;
}

const listOf = (panes) => (Array.isArray(panes) ? panes : []).filter((p) => p && typeof p === "object");

export function ownPane(panes, spaces) {
  const tab = activeTab(spaces);
  const mine = listOf(panes).filter((p) => tab && p.tab === tab.id && p.mod === "agent-chat");
  return mine.length === 1 ? mine[0].pane : null;
}

export function chatPane(panes, pane) {
  const me = listOf(panes).find((p) => p.pane === pane);
  return me?.mod === "agent-chat" ? pane : null;
}

export function paneShown(panes, spaces, pane) {
  const tab = activeTab(spaces);
  const list = listOf(panes);
  const me = list.find((p) => p.pane === pane);
  if (!pane || !tab || me?.mod !== "agent-chat" || me.tab !== tab.id) return false;
  const zoomed = list.find((p) => p.tab === tab.id && p.zoomed);
  return !zoomed || zoomed.pane === pane;
}

export function questionsTouched(changed, bridge) {
  if (!Array.isArray(changed)) return true;
  const dir = `${bridge}/questions`;
  return changed.some((path) => path === dir || path.startsWith(`${dir}/`) || dir.startsWith(`${path}/`));
}

export const panelId = (now, random) => `${now.toString(36)}-${Math.floor(random * 2 ** 32).toString(36)}`;
