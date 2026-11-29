export const WAIT_MS = 4000;
export const CONFIRM_MS = 15000;
export const POLL_MS = 150;
export const TYPE_MS = 90000;

const RULE = "─".repeat(20);
const ROW = /^(❯|\s)\s?(\d+)\.\s(\[(.)\]\s)?(.*)$/u;
const OPTION_LINE = /^\s*❯?\s*\d+\.\s/u;
const squash = (text) => String(text ?? "").replace(/\s+/g, "");
const fits = (shown, want) => Boolean(squash(shown)) && squash(want).startsWith(squash(shown));

export function dialogBlock(text) {
  const lines = String(text ?? "").split("\n").map((line) => line.trimEnd());
  let end = -1;
  lines.forEach((line, at) => { if (line.includes("Esc to cancel")) end = at; });
  if (end === -1) return null;
  const rules = [];
  for (let at = 0; at < end; at += 1) if (lines[at].startsWith(RULE)) rules.push(at);
  return rules.length < 2 ? null : lines.slice(rules[rules.length - 2], end + 1);
}

export function optionRows(block) {
  return (block ?? []).flatMap((line) => {
    const m = ROW.exec(line ?? "");
    return m ? [{ cursor: m[1] === "❯", n: Number(m[2]), box: m[4] ?? null, label: m[5].trim() }] : [];
  });
}

function questionLines(block) {
  const first = block.findIndex((line) => ROW.test(line));
  return block.slice(2, first === -1 ? block.length : first).map((line) => line.replace(/^\s*│/u, "")).filter((line) => line.trim());
}

export function screenFor(question, block) {
  if (!block) return "the dialog is not on screen";
  if (squash(questionLines(block).join("")) !== squash(question.question)) return `the dialog on screen does not ask "${question.question}"`;
  const rows = optionRows(block);
  const n = question.options.length;
  const same = question.options.every((option, at) => rows[at]?.n === at + 1 && fits(rows[at].label, option.label));
  return same && rows[n]?.n === n + 1 ? null : "the options on screen differ from the card";
}

export function untouched(block, count) {
  const rows = optionRows(block);
  const header = block[1] ?? "";
  if (count > 1 && !header.trimStart().startsWith("←")) return "the dialog shows no row of questions";
  if (header.includes("☒")) return "the dialog already holds an answer";
  if (!rows[0]?.cursor) return "the dialog's cursor has moved";
  if (rows.some((row) => row.box !== null && row.box !== " ")) return "the dialog already holds a choice";
  const other = rows.find((row) => /^Type something/.test(row.label));
  return other ? null : "the dialog already holds typed text";
}

const cursorOn = (block, n) => optionRows(block).some((row) => row.cursor && row.n === n);
const boxOf = (block, n) => optionRows(block).find((row) => row.n === n)?.box ?? null;
const cursorLines = (block) => (block ?? []).filter((line) => line.startsWith("❯")).join("\n");

export function reviewOf(text) {
  const lines = String(text ?? "").split("\n").map((line) => line.trimEnd());
  let start = -1;
  lines.forEach((line, at) => { if (line.trim() === "Review your answers") start = at; });
  if (start === -1) return null;
  const answers = [];
  let open = false;
  let submit = false;
  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("│")) open = false;
    else if (OPTION_LINE.test(line)) {
      submit = submit || /^❯?\s*1\.\s+Submit answers$/u.test(trimmed);
      open = false;
    } else if (trimmed.startsWith("●")) open = false;
    else if (trimmed.startsWith("→")) {
      answers.push(trimmed.slice(1).trim());
      open = true;
    } else if (!trimmed) open = false;
    else if (open) answers[answers.length - 1] += ` ${trimmed}`;
  }
  return { answers, submit };
}

export function blockedOn(got, turn) {
  const status = got?.status;
  if (!status || typeof status !== "object" || status.state !== "blocked" || status.kind !== "question") return "the terminal is not waiting on a question";
  return turn === undefined || got.turn === turn ? null : "the terminal moved on to another turn";
}

export function planOf(card, state) {
  return card.questions.map((q, at) => {
    const text = (state.texts[at] ?? "").trim();
    const picks = [...(state.picks[at] ?? [])].sort((a, b) => a - b);
    return { picks: q.multiSelect ? picks : text ? [] : picks.slice(0, 1), text };
  });
}

const quotedPart = (part) => (part.includes(", ") || part.includes("\"") ? JSON.stringify(part) : part);

export function expectedOf(card, plan) {
  return Object.fromEntries(card.questions.map((q, at) => {
    const labels = plan[at].picks.map((n) => q.options[n].label);
    return [q.question, q.multiSelect ? [...labels, plan[at].text].filter(Boolean).map(quotedPart).join(", ") : plan[at].text || labels[0] || ""];
  }));
}

function planProblem(card, plan) {
  if (card.questions.some((q) => q.options.length < 1)) return "a question has no options";
  if (card.questions.some((q) => q.options.length > 8)) return "a question has more options than the keys can reach";
  if (plan.some((a) => /[\r\n]/.test(a.text))) return "a typed answer holds a line break";
  if (plan.some((a) => a.text.startsWith("-"))) return "a typed answer starts with a dash, which hc would read as an option";
  if (card.questions.some((q, at) => !q.multiSelect && !plan[at].text && plan[at].picks.length !== 1)) return "a question has no answer";
  return null;
}

class Stop extends Error {}

const stop = (why) => { throw new Stop(why); };

export async function call(io, args) {
  let result;
  try {
    result = await io.hc([...args, "--json"]);
  } catch {
    return null;
  }
  if (!result || result.code !== 0) return null;
  try {
    const doc = JSON.parse(result.stdout);
    return doc && typeof doc === "object" && !doc.error ? doc : null;
  } catch {
    return null;
  }
}

function driver(io, terminal) {
  const run = { turn: undefined, typed: false };

  const screen = async () => (await call(io, ["read", terminal]))?.text ?? "";

  async function guard(expect) {
    if (!io.alive()) stop("the panel closed");
    const barrier = await call(io, ["keys", terminal, "f12"]);
    if (!barrier) stop("the terminal refused a key");
    if (barrier.status !== "blocked" || barrier.turn !== run.turn) stop("the terminal moved on to another turn");
    const why = expect(await screen());
    if (why) stop(why);
    const bad = blockedOn(await call(io, ["get", terminal]), run.turn);
    if (bad) stop(bad);
  }

  async function landed(args, final) {
    if (!io.alive()) stop("the panel closed");
    const result = await call(io, args);
    run.typed = true;
    if (!result) stop("the terminal refused a key");
    if (!final && (result.status !== "blocked" || result.turn !== run.turn)) stop("a key went in after the dialog closed");
  }

  const unchanged = (seen) => (text) => {
    const now = dialogBlock(text);
    return now && now.join("\n") === seen.join("\n") ? null : "the dialog changed on screen";
  };

  async function press(key, expect, final = false) {
    await guard(expect);
    await landed(["keys", terminal, key], final);
  }

  async function paste(text, expect, final = false) {
    await guard(expect);
    await landed(["send", terminal, text, "--force"], final);
  }

  async function waitFor(test, why) {
    const end = io.now() + WAIT_MS;
    for (;;) {
      if (!io.alive()) stop("the panel closed");
      const text = await screen();
      const block = dialogBlock(text);
      if (test(block, text)) return block;
      if (io.now() >= end) stop(why);
      await io.sleep(POLL_MS);
    }
  }

  async function start(card) {
    const got = await call(io, ["get", terminal]);
    const bad = blockedOn(got, undefined);
    if (bad) stop(bad);
    const msg = String(got.status.msg ?? "");
    if (/^\s*answer:/i.test(msg) && !squash(msg).includes(squash(card.questions[0].question))) stop("the terminal is waiting on another question");
    if (!Number.isFinite(got.turn)) stop("the terminal reports no turn");
    run.turn = got.turn;
    const block = dialogBlock(await screen());
    const why = screenFor(card.questions[0], block) ?? untouched(block, card.questions.length);
    if (why) stop(why);
    return block;
  }

  async function single(q, a, block, final) {
    const other = q.options.length + 1;
    if (!a.text) return press(String(a.picks[0] + 1), unchanged(block), final);
    await press(String(other), unchanged(block));
    const typing = await waitFor((b) => !screenFor(q, b) && cursorOn(b, other), "the cursor did not reach Type something");
    await paste(a.text, unchanged(typing), final);
  }

  async function multi(q, a, block) {
    const shown = (b) => !screenFor(q, b);
    for (const [at] of q.options.entries()) {
      const want = a.picks.includes(at);
      if ((boxOf(block, at + 1) === "✔") === want) continue;
      await press(String(at + 1), unchanged(block));
      block = await waitFor((b) => shown(b) && (boxOf(b, at + 1) === "✔") === want, `the choice of "${q.options[at].label}" did not show`);
    }
    const other = q.options.length + 1;
    if (a.text) {
      await paste(a.text, unchanged(block));
      const typedRow = (b) => shown(b) && optionRows(b).some((row) => row.n === other && fits(row.label.replace(/^Type something\.?$/, ""), a.text));
      block = await waitFor(typedRow, "the typed answer did not show in its row");
      if (boxOf(block, other) !== "✔") {
        await press("enter", unchanged(block));
        block = await waitFor((b) => typedRow(b) && boxOf(b, other) === "✔", "the typed answer did not stay chosen");
      }
    }
    for (let step = 0; step < q.options.length + 3; step += 1) {
      if (block.some((line) => /^❯\s+(Submit|Next)$/u.test(line))) return press("enter", unchanged(block));
      const before = cursorLines(block);
      await press("down", unchanged(block));
      block = await waitFor((b) => shown(b) && cursorLines(b) !== before, "the cursor did not move");
    }
    stop("the dialog shows no Submit row");
  }

  async function review(expected) {
    const matches = (text) => {
      const shown = reviewOf(text);
      if (!shown?.submit) return "the review of the answers is not on screen";
      const same = shown.answers.length === expected.length && shown.answers.every((answer, at) => squash(answer) === squash(expected[at]));
      return same ? null : "the review shows other answers than the card";
    };
    await waitFor((_block, text) => reviewOf(text)?.submit, "the review of the answers did not show");
    await press("1", matches, true);
  }

  async function answer(card, plan, first) {
    const count = card.questions.length;
    let block = first;
    for (const [at, q] of card.questions.entries()) {
      if (at > 0) block = await waitFor((b) => !screenFor(q, b), `the dialog did not move on to "${q.question}"`);
      if (q.multiSelect) await multi(q, plan[at], block);
      else await single(q, plan[at], block, count === 1);
    }
    if (count > 1 || card.questions[0].multiSelect) await review(Object.values(expectedOf(card, plan)));
  }

  async function cancel(block) {
    await press("esc", unchanged(block), true);
  }

  return { run, start, answer, cancel };
}

async function confirmed(io, card, test) {
  const end = io.now() + CONFIRM_MS;
  for (;;) {
    const item = await io.settled(card.id);
    if (item && item.status !== "open") return test(item) ? { ok: true } : { ok: false, typed: true, why: "Claude received a different answer than the card's" };
    if (io.now() >= end) return { ok: false, typed: true, why: "Claude did not confirm the answer in time" };
    await io.sleep(POLL_MS);
  }
}

export async function typeAnswer(io, terminal, card, state) {
  const plan = planOf(card, state);
  const problem = planProblem(card, plan);
  if (problem) return { ok: false, typed: false, why: problem };
  const d = driver(io, terminal);
  try {
    await d.answer(card, plan, await d.start(card));
  } catch (error) {
    return { ok: false, typed: d.run.typed, why: error instanceof Stop ? error.message : "the typing failed" };
  }
  const expected = expectedOf(card, plan);
  return confirmed(io, card, (item) => item.status === "answered" && card.questions.every((q) => item.answers?.[q.question] === expected[q.question]));
}

export async function typeCancel(io, terminal, card) {
  const d = driver(io, terminal);
  try {
    await d.cancel(await d.start(card));
  } catch (error) {
    return { ok: false, typed: d.run.typed, why: error instanceof Stop ? error.message : "the typing failed" };
  }
  return confirmed(io, card, (item) => item.status === "declined");
}
