const RULE = "─".repeat(60);

function wrap(text, width) {
  const out = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && `${line} ${word}`.length > width) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...out, line];
}

export function claudeDialog(questions, { terminal = "t1", turn = 7, width = 200, msg } = {}) {
  const sim = {
    terminal, turn, width, questions, msg,
    state: "blocked",
    tab: 0,
    cursor: questions.map(() => 1),
    picks: questions.map(() => new Set()),
    texts: questions.map(() => ""),
    textOn: questions.map(() => false),
    done: questions.map(() => null),
    typing: false,
    review: false,
    result: null,
    calls: [],
    before: [],
    tag: "",
    scrollback: ["❯ Ask me something", "", "⏺ Asking."],
  };

  const q = () => questions[sim.tab];
  const n = () => q().options.length;

  function valueOf(at) {
    const question = questions[at];
    if (!question.multiSelect) return sim.done[at];
    const labels = question.options.filter((_o, i) => sim.picks[at].has(i + 1)).map((o) => o.label);
    return [...labels, sim.textOn[at] ? sim.texts[at] : ""].filter(Boolean).map((part) => (part.includes(", ") || part.includes("\"") ? JSON.stringify(part) : part)).join(", ");
  }

  function finish(status) {
    sim.state = "working";
    sim.result = status === "declined" ? { kind: "question", status: "declined", answers: null } : { kind: "question", status: "answered", answers: Object.fromEntries(questions.map((question, at) => [question.question, valueOf(at)])) };
  }

  function advance() {
    if (sim.tab + 1 < questions.length) {
      sim.tab += 1;
      sim.typing = false;
    } else if (questions.length > 1 || questions[0].multiSelect) sim.review = true;
    else finish("answered");
  }

  function key(name) {
    if (sim.state !== "blocked" || name === "f12" || sim.drop?.(name, sim)) return;
    if (sim.review) {
      if (name === "1") finish("answered");
      if (name === "2" || name === "esc") finish("declined");
      return;
    }
    if (name === "esc") return finish("declined");
    const question = q();
    const count = n();
    const digit = /^\d$/.test(name) ? Number(name) : null;
    const last = question.multiSelect ? count + 2 : count + 1;
    if (digit !== null && digit >= 1 && digit <= count) {
      sim.cursor[sim.tab] = digit;
      if (question.multiSelect) {
        const picks = sim.picks[sim.tab];
        if (picks.has(digit)) picks.delete(digit);
        else picks.add(digit);
      } else {
        sim.done[sim.tab] = question.options[digit - 1].label;
        advance();
      }
    } else if (digit === count + 1) {
      sim.cursor[sim.tab] = count + 1;
      sim.typing = true;
    } else if (name === "down") sim.cursor[sim.tab] = sim.endless ? (sim.cursor[sim.tab] % last) + 1 : Math.min(last, sim.cursor[sim.tab] + 1);
    else if (name === "up") sim.cursor[sim.tab] = Math.max(1, sim.cursor[sim.tab] - 1);
    else if (name === "enter") {
      const at = sim.cursor[sim.tab];
      if (question.multiSelect && at === count + 2) advance();
      else if (question.multiSelect && at === count + 1) sim.textOn[sim.tab] = !sim.textOn[sim.tab];
      else if (question.multiSelect) key(String(at));
      else if (at === count + 1 && sim.texts[sim.tab]) {
        sim.done[sim.tab] = sim.texts[sim.tab];
        advance();
      } else if (at <= count) key(String(at));
    }
  }

  function paste(text) {
    if (sim.state !== "blocked") {
      sim.scrollback.push(`❯ ${text}`);
      sim.prompted = text;
      sim.state = "working";
      return;
    }
    const question = q();
    if ((!question.multiSelect && !sim.typing) || sim.drop?.(`send:${text}`, sim)) return;
    sim.texts[sim.tab] = `${sim.tag}${text}`;
    sim.cursor[sim.tab] = n() + 1;
    if (question.multiSelect) return;
    key("enter");
  }

  function header() {
    if (questions.length === 1) return ` ☐ ${questions[0].header}`;
    const tabs = questions.map((question, at) => `${sim.done[at] !== null || (question.multiSelect && at < sim.tab) || sim.review ? "☒" : "☐"} ${question.header}`);
    return `←  ${tabs.join("  ")}  ✔ Submit  →`;
  }

  function screen() {
    const lines = [...sim.scrollback, "", RULE, header(), ""];
    if (sim.state !== "blocked") return [...sim.scrollback, "", "✻ Working…"].join("\n");
    if (sim.review) {
      lines.push("Review your answers", "");
      questions.forEach((question, at) => {
        const asked = wrap(question.question, sim.width - 6);
        lines.push(...(asked.length > 1 ? asked.map((line, i) => ` │ ${i ? " " : "●"} ${line}`) : [` ● ${asked[0]}`]), `   → ${valueOf(at)}`);
      });
      lines.push("", "❯ 1. Submit answers", "  2. Cancel", "", "Enter to select · Esc to cancel");
      return lines.join("\n");
    }
    const question = q();
    const count = n();
    const cursor = sim.cursor[sim.tab];
    const asked = wrap(question.question, sim.width - 2);
    lines.push(...(asked.length > 1 ? asked.map((line) => `│ ${line}`) : asked), "");
    const mark = (at) => (cursor === at ? "❯" : " ");
    question.options.forEach((option, i) => {
      const box = question.multiSelect ? `[${sim.picks[sim.tab].has(i + 1) ? "✔" : " "}] ` : "";
      lines.push(`${mark(i + 1)} ${i + 1}. ${box}${option.label}`);
      if (option.description) lines.push(`     ${option.description}`);
    });
    const text = sim.texts[sim.tab];
    const box = question.multiSelect ? `[${sim.textOn[sim.tab] ? "✔" : " "}] ` : "";
    lines.push(`${mark(count + 1)} ${count + 1}. ${box}${text || "Type something."}`);
    if (question.multiSelect) lines.push(`${mark(count + 2)} ${sim.endless ? "Done" : sim.tab + 1 < questions.length ? "Next" : "Submit"}`);
    lines.push(RULE, `  ${count + (question.multiSelect ? 3 : 2)}. Chat about this`, "", "Enter to select · ↑/↓ to navigate · Esc to cancel");
    return lines.join("\n");
  }

  const reply = (doc) => ({ code: 0, stdout: JSON.stringify(doc), stderr: "" });

  sim.hc = async (args) => {
    sim.calls.push(args);
    for (const hook of sim.before) hook(args, sim);
    const [cmd, target, ...rest] = args;
    if (args.at(-1) !== "--json") return { code: 2, stdout: "", stderr: "no --json" };
    if (target !== sim.terminal) return { code: 1, stdout: "", stderr: "no such terminal" };
    if (sim.refuse?.(args)) return { code: 1, stdout: JSON.stringify({ error: "refused" }), stderr: "" };
    const status = () => (sim.state === "blocked" ? "blocked" : "working");
    if (cmd === "get") {
      return reply({
        address: sim.terminal, turn: sim.turn,
        status: sim.state === "blocked"
          ? { app: "claude-code", kind: "question", msg: sim.msg ?? `answer: ${questions[0].question} (${questions[0].options.map((o) => o.label).join(" · ")})`, state: "blocked" }
          : { app: "claude-code", state: sim.state },
      });
    }
    if (cmd === "read") return reply({ complete: true, how: "screen", text: screen() });
    if (cmd === "keys") {
      for (const name of rest.slice(0, -1)) key(name);
      return reply({ status: status(), turn: sim.turn });
    }
    if (cmd === "send") {
      if (!rest.includes("--force") && sim.state === "blocked") return { code: 1, stdout: JSON.stringify({ error: "blocked" }), stderr: "" };
      paste(rest[0]);
      return reply({ started: sim.state !== "blocked", status: status(), turn: sim.turn });
    }
    return { code: 1, stdout: "", stderr: "unknown" };
  };

  sim.screen = screen;
  return sim;
}
