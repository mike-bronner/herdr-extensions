const RULE = "─".repeat(120);
const DASH = "╌".repeat(120);
const AMEND = { 1: "Yes, and tell Claude what to do next" };

export const BASH_ROWS = ["Yes", "Yes, and don’t ask again for: curl *", "Yes, and switch to auto mode · auto mode handles these prompts for you", "No"];

export function permissionPrompt({ terminal = "t1", turn = 25, command = "curl --version", rows = BASH_ROWS, agent = null, rule = null } = {}) {
  const sim = {
    terminal, turn, command, rows: [...rows], agent, rule,
    state: "blocked",
    cursor: 1,
    amended: null,
    result: null,
    calls: [],
    before: [],
    prompted: null,
  };

  const msg = () => `approve Bash: ${command.split("\n").map((line) => line.trim()).filter(Boolean).join(" ")}`;

  function finish(row, text = null) {
    const label = sim.rows[row - 1];
    sim.state = "working";
    sim.turn += 1;
    sim.result = { row, label, text, decision: /^No/.test(label) ? "reject" : "accept" };
  }

  function key(name) {
    if (sim.state !== "blocked" || name === "f12" || sim.drop?.(name, sim)) return;
    const last = sim.rows.length;
    const digit = /^\d$/.test(name) ? Number(name) : null;
    if (digit !== null && digit >= 1 && digit <= last) return finish(digit);
    if (name === "esc") return finish(last);
    if (name === "down") sim.cursor = Math.min(last, sim.cursor + 1);
    if (name === "up") sim.cursor = Math.max(1, sim.cursor - 1);
    if (name === "enter" && !sim.amended) finish(sim.cursor);
    if (name === "tab" && !sim.amended && (sim.cursor === 1 || sim.cursor === last)) {
      sim.amended = sim.cursor;
      sim.rows[sim.cursor - 1] = sim.cursor === 1 ? AMEND[1] : "No, and tell Claude what to do differently";
    }
  }

  function paste(text) {
    if (sim.state !== "blocked") {
      sim.prompted = text;
      return;
    }
    if (!sim.amended) return;
    finish(sim.amended, text);
  }

  function screen() {
    const lines = ["❯ Run curl", "", `⏺ Bash(${command.split("\n")[0]})`, "  ⎿  Waiting…", ""];
    if (sim.state !== "blocked") return [...lines.slice(0, 3), "", "✻ Working…"].join("\n");
    const body = command.split("\n");
    lines.push(RULE, ` Bash command${agent ? ` · from the ${agent} agent` : ""}`, " Print curl version", DASH, ...(body.length > 1 ? body.map((line) => ` │ ${line}`) : [` ${command}`]), DASH);
    if (sim.rule) lines.push(` ${sim.rule}`, " /permissions to update rules", "");
    lines.push(" Do you want to proceed?");
    sim.rows.forEach((label, at) => lines.push(`${sim.cursor === at + 1 ? " ❯" : "  "} ${at + 1}. ${label}`));
    lines.push("", sim.amended ? " Esc to cancel" : " Esc to cancel · Tab to amend");
    return lines.join("\n");
  }

  const reply = (doc) => ({ code: 0, stdout: JSON.stringify(doc), stderr: "" });

  sim.hc = async (args) => {
    sim.calls.push(args);
    for (const hook of sim.before) hook(args, sim);
    const [cmd, target, ...rest] = args;
    if (args.at(-1) !== "--json") return { code: 2, stdout: "", stderr: "no --json" };
    if (target !== sim.terminal) return { code: 1, stdout: "", stderr: "no such terminal" };
    const status = () => (sim.state === "blocked" ? "blocked" : "working");
    if (cmd === "get") {
      return reply({
        address: sim.terminal, turn: sim.turn,
        status: sim.state === "blocked" ? { app: "claude-code", kind: "permission", msg: sim.msg ?? msg(), state: "blocked" } : { app: "claude-code", state: sim.state },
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
  sim.got = () => ({ turn: sim.turn, status: sim.state === "blocked" ? { state: "blocked", kind: "permission", msg: sim.msg ?? msg() } : { state: sim.state } });
  return sim;
}
