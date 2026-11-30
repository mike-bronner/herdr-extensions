import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const record = (entry) => process.env.FAKE_CLAUDE_RECORD && appendFileSync(process.env.FAKE_CLAUDE_RECORD, `${JSON.stringify(entry)}\n`);
const send = (msg) => new Promise((resolve) => process.stdout.write(`${JSON.stringify(msg)}\n`, resolve));
const isInit = (line) => line.dir === "out" && line.msg.type === "control_response" && "commands" in (line.msg.response?.response ?? {});

async function replay(path) {
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const script = lines.filter((line) => ["out", "stderr", "signal", "exit", "await"].includes(line.dir) && !isInit(line));
  const init = lines.find(isInit)?.msg;
  const answers = new Map();
  const waiters = new Map();
  let initialized = null;
  let closed = false;
  let release;
  const ended = new Promise((resolve) => (release = resolve));
  const answered = (id) => (answers.has(id) ? Promise.resolve(answers.get(id)) : new Promise((resolve) => waiters.set(id, resolve)));

  if (process.env.FAKE_CLAUDE_STUBBORN) process.on("SIGTERM", () => {});
  record({ pid: process.pid, argv: process.argv.slice(2), cwd: process.cwd(), env: process.env });
  createInterface({ input: process.stdin }).on("line", (text) => {
    if (!text.trim()) return;
    const msg = JSON.parse(text);
    record({ in: msg });
    if (msg.type === "control_request" && msg.request?.subtype === "initialize") initialized?.(msg.request_id);
    else if (msg.type === "control_request") send({ type: "control_response", response: { subtype: "success", request_id: msg.request_id, response: {} } });
    if (msg.type === "control_response") {
      answers.set(msg.response?.request_id, msg.response);
      waiters.get(msg.response?.request_id)?.(msg.response);
    }
  }).on("close", () => {
    closed = true;
    release();
  });

  if (init) {
    const id = await new Promise((resolve) => (initialized = resolve));
    await send({ ...init, response: { ...init.response, request_id: id } });
  }
  for (const line of script) {
    if (line.dir === "stderr") await new Promise((resolve) => process.stderr.write(line.raw ? line.msg : `${line.msg}\n`, resolve));
    while (line.dir === "await" && !existsSync(line.msg)) await new Promise((resolve) => setTimeout(resolve, 20));
    if (line.dir === "signal") process.kill(process.pid, line.msg);
    if (line.dir === "exit") process.exit(line.msg.code ?? 0);
    if (line.dir !== "out") continue;
    await send(line.msg);
    if (line.msg.type !== "control_request") continue;
    if (line.withdraw) await send({ type: "control_cancel_request", request_id: line.msg.request_id });
    else await answered(line.msg.request_id);
  }
  if (process.env.FAKE_CLAUDE_STUBBORN) return void setInterval(() => {}, 1000);
  if (process.env.FAKE_CLAUDE_HOLD && !closed) await ended;
  process.exit(0);
}

if (process.env.FAKE_CLAUDE_WIRE) replay(process.env.FAKE_CLAUDE_WIRE);
