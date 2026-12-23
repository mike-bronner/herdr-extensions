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

export const freshState = (card) => ({ tab: 0, cursor: 0, picks: card.questions.map(() => []), texts: card.questions.map(() => ""), sending: false });

export const tabbed = (card) => card.questions.length > 1;

export const tabOf = (card, state) => (tabbed(card) ? Math.max(0, Math.min(card.questions.length - 1, state.tab ?? 0)) : 0);

const optionStops = (card, q) => card.questions[q].options.map((_o, option) => ({ q, option }));

export function stops(card, tab = 0) {
  if (card.unreadable) return [{ cancel: true }];
  const q = tabbed(card) ? tab : 0;
  return [...optionStops(card, q), { q, other: true }, ...(card.questions[q].multiSelect ? [{ q, next: true }] : []), { cancel: true }];
}

const KINDS = ["other", "next", "cancel"];

export const stopOf = (card, match, tab = 0) => stops(card, tab).findIndex((s) => s.q === match.q && s.option === match.option && KINDS.every((kind) => Boolean(s[kind]) === Boolean(match[kind])));

export function answerOf(card, state) {
  const answers = {};
  for (const [at, q] of card.questions.entries()) {
    const value = answerFor(q, state.picks[at], state.texts[at]);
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

export const answered = (card, state, at) => Boolean(answerFor(card.questions[at], state.picks[at], state.texts[at]));

const unanswered = (card, state) => card.questions.findIndex((_q, at) => !answered(card, state, at));

export const lastOpen = (card, state, q) => card.questions.every((_q, at) => at === q || answered(card, state, at));

export function unsentWhy(card, state) {
  const missing = unanswered(card, state);
  if (missing === -1) return null;
  const q = card.questions[missing];
  return tabbed(card) ? `Not sent: ${q.header || `Question ${missing + 1}`} has no answer yet.` : "Not sent: pick an option or type your own answer first.";
}

function pick(card, state, q, option, on) {
  const picks = state.picks.map((list) => [...list]);
  const texts = [...state.texts];
  if (card.questions[q].multiSelect) {
    const was = picks[q].includes(option);
    if (!was) picks[q] = [...picks[q], option];
    else if (!on) picks[q] = picks[q].filter((n) => n !== option);
  } else {
    picks[q] = [option];
    texts[q] = "";
  }
  return { ...state, picks, texts, note: null };
}

export function typed(card, state, q, text) {
  const texts = [...state.texts];
  texts[q] = text;
  const picks = state.picks.map((list) => [...list]);
  if (!card.questions[q].multiSelect && text.trim()) picks[q] = [];
  return { ...state, texts, picks, note: null };
}

export const toTab = (card, state, tab) => (tabbed(card) ? { ...state, tab: Math.max(0, Math.min(card.questions.length - 1, tab)), cursor: 0 } : state);

export function finish(card, state, q) {
  if (!answered(card, state, q)) return { state: { ...state, note: "Not sent: pick an option or type your own answer first." }, effect: null };
  const count = card.questions.length;
  const next = Array.from({ length: count }, (_x, n) => (q + 1 + n) % count).find((at) => !answered(card, state, at));
  return next === undefined ? { state, effect: "send" } : { state: toTab(card, state, next), effect: null };
}

export function cardStep(card, state, action) {
  const tab = tabOf(card, state);
  const list = stops(card, tab);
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
      if (stop.next) return finish(card, at, stop.q);
      if (stop.cancel) return { state: at, effect: "cancel" };
      const next = { ...pick(card, state, stop.q, stop.option, action === "choose"), cursor: here };
      return action === "choose" ? finish(card, next, stop.q) : { state: next, effect: null };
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

const asks = (item) => (card) => card.id === item.id || card.tool_use_id === item.id;

export const hiddenQuestion = (item, cards, answered = []) => item?.kind === "question" && (cards.some(asks(item)) || (item.status === "open" && answered.some(asks(item))));

const itemsIn = (list) => (Array.isArray(list) ? list : []).flatMap((item) => (item && typeof item === "object" ? [item, ...itemsIn(item.transcript)] : []));

export function stillOpen(answered, turns) {
  if (!answered.length) return answered;
  const settled = itemsIn((Array.isArray(turns) ? turns : []).flatMap((turn) => (Array.isArray(turn?.items) ? turn.items : []))).filter((item) => item.kind === "question" && item.status !== "open");
  return answered.filter((card) => !settled.some((item) => asks(item)(card)));
}

export const withoutCards = (list, cards, answered = []) => list.filter((row) => !hiddenQuestion(row.item, cards, answered));

const listOf = (panes) => (Array.isArray(panes) ? panes : []).filter((p) => p && typeof p === "object");

const chatIds = (panes) => new Set(listOf(panes).filter((p) => p.mod === "agent-chat").map((p) => p.pane));

export const newChatPane = (before, after) => {
  const old = chatIds(before);
  const added = [...chatIds(after)].filter((pane) => !old.has(pane));
  return added.length === 1 ? added[0] : null;
};

export function chatPane(panes, pane) {
  const me = listOf(panes).find((p) => p.pane === pane);
  return me?.mod === "agent-chat" ? pane : null;
}

export const SLIDE_MS = 180;

export const MEASURE_WAIT_MS = 1000;

export const freshSlide = () => ({ cards: [], gone: null, height: null, round: 0, active: null, keys: false, answers: new Map() });

export function slideStep(slide, shown, now) {
  if (shown.length) {
    const replaced = slide.cards.length && !shown.some((card) => slide.cards.some((was) => was.id === card.id));
    return { ...slide, cards: shown, gone: null, ...(replaced ? { height: null, round: slide.round + 1 } : {}) };
  }
  if (!slide.cards.length) return slide;
  if (slide.gone === null) return { ...slide, gone: now };
  return now - slide.gone < SLIDE_MS ? slide : freshSlide();
}

export const slideHeight = (slide) => (slide.gone === null && slide.height !== null ? slide.height : 0);
