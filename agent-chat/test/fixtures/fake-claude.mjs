import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const record = (entry) => process.env.FAKE_CLAUDE_RECORD && appendFileSync(process.env.FAKE_CLAUDE_RECORD, `${JSON.stringify(entry)}\n`);
const send = (msg) => new Promise((resolve) => process.stdout.write(`${JSON.stringify(msg)}\n`, resolve));
const isInit = (line) => line.dir === "out" && line.msg.type === "control_response" && "commands" in (line.msg.response?.response ?? {});
const unmarked = ({ sdk_host_only, ...msg }) => msg;
const shown = (msg) => (msg.subtype === "session_state_changed" && process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS === "1" ? unmarked(msg) : msg);
const fits = (msg, want) => Object.entries(want).every(([key, value]) => (key === "subtype" ? msg.request?.subtype === value : msg[key] === value));

async function replay(path) {
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const script = lines.filter((line) => ["out", "stderr", "signal", "exit", "await", "expect", "replay", "pause"].includes(line.dir) && !isInit(line));
  const replies = lines.filter((line) => line.dir === "reply");
  const init = lines.find(isInit);
  const answers = new Map();
  const waiters = new Map();
  const inputs = [];
  let arrived = () => {};
  let cursor = 0;
  let expected = null;
  let initialized = null;
  let closed = false;
  let release;
  const ended = new Promise((resolve) => (release = resolve));
  const answered = (id) => (answers.has(id) ? Promise.resolve(answers.get(id)) : new Promise((resolve) => waiters.set(id, resolve)));
  const expect = async (want) => {
    for (;;) {
      const index = inputs.findIndex((msg, at) => at >= cursor && fits(msg, want));
      if (index >= 0) {
        cursor = index + 1;
        return inputs[index];
      }
      await new Promise((resolve) => (arrived = resolve));
    }
  };
  const reply = (msg) => {
    const index = replies.findIndex((line) => line.subtype === msg.request?.subtype);
    const line = index >= 0 ? replies.splice(index, 1)[0] : {};
    const users = inputs.filter((input) => input.type === "user");
    const body = line.keep ? { still_queued: line.keep.map((nth) => users[nth]?.uuid) } : "response" in line ? line.response : {};
    const response = line.error ? { subtype: "error", request_id: msg.request_id, error: line.error } : { subtype: "success", request_id: msg.request_id, response: body };
    const answer = () => send({ type: "control_response", response });
    if (line.gate) return (async () => {
      while (!existsSync(line.gate)) await new Promise((resolve) => setTimeout(resolve, 20));
      answer();
    })();
    return line.delay ? setTimeout(answer, line.delay) : answer();
  };

  if (process.env.FAKE_CLAUDE_STUBBORN) process.on("SIGTERM", () => {});
  record({ pid: process.pid, argv: process.argv.slice(2), cwd: process.cwd(), env: process.env });
  if (process.env.FAKE_CLAUDE_SESSION) {
    const sessions = join(process.env.CLAUDE_CONFIG_DIR, "sessions");
    mkdirSync(sessions, { recursive: true });
    writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: process.env.FAKE_CLAUDE_SESSION, kind: "interactive", entrypoint: "sdk-cli" }));
  }
  createInterface({ input: process.stdin }).on("line", (text) => {
    if (!text.trim()) return;
    const msg = JSON.parse(text);
    record({ in: msg });
    inputs.push(msg);
    arrived();
    if (msg.type === "control_request" && msg.request?.subtype === "initialize") initialized?.(msg.request_id);
    else if (msg.type === "control_request") reply(msg);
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
    if (init.late) await ended;
    while (init.gate && !existsSync(init.gate)) await new Promise((resolve) => setTimeout(resolve, 20));
    await send({ ...init.msg, response: { ...init.msg.response, request_id: id } });
  }
  for (const line of script) {
    if (line.dir === "stderr") await new Promise((resolve) => process.stderr.write(line.raw ? line.msg : `${line.msg}\n`, resolve));
    while (line.dir === "await" && !existsSync(line.msg)) await new Promise((resolve) => setTimeout(resolve, 20));
    if (line.dir === "pause") await new Promise((resolve) => setTimeout(resolve, line.ms));
    if (line.dir === "expect") {
      const msg = await expect(line.msg);
      if (msg.type === "user") expected = msg;
    }
    if (line.dir === "replay") {
      const target = line.nth === undefined ? expected : inputs.filter((msg) => msg.type === "user")[line.nth];
      await send({ type: "user", message: target.message, session_id: line.session_id ?? "fake-session", parent_tool_use_id: null, uuid: line.uuid ?? target.uuid, isReplay: true });
    }
    if (line.dir === "signal") process.kill(process.pid, line.msg);
    if (line.dir === "exit") process.exit(line.msg.code ?? 0);
    if (line.dir !== "out") continue;
    await send(shown(line.msg));
    if (line.msg.type !== "control_request") continue;
    if (line.withdraw) await send({ type: "control_cancel_request", request_id: line.msg.request_id });
    else if (!line.open) await answered(line.msg.request_id);
  }
  if (process.env.FAKE_CLAUDE_STUBBORN) return void setInterval(() => {}, 1000);
  if (process.env.FAKE_CLAUDE_HOLD && !closed) await ended;
  process.exit(0);
}

if (process.env.FAKE_CLAUDE_WIRE) replay(process.env.FAKE_CLAUDE_WIRE);
