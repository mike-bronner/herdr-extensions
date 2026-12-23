import { Buffer } from "buffer";

export const ARGUMENT_BYTES = 98304;
export const INSTALL_TIMEOUT_MS = 300000;
export const HOST_FILES = ["host.mjs", "version.json", "package.json", "package-lock.json"];
export const REMOTE_ROOT = "~/.config/herdr-app/agent-chat";

const text = (bytes) => Buffer.from(bytes).toString("utf8");
const remoteOf = (machine) => (typeof machine === "string" && machine !== "" ? machine : null);

export function partsOf(name, bytes, bound = ARGUMENT_BYTES) {
  const data = Buffer.from(bytes).toString("base64");
  const parts = [];
  let at = 0;
  do {
    const prefix = `${name}:${parts.length}:`;
    const size = Math.floor((bound - prefix.length) / 4) * 4;
    parts.push(prefix + data.slice(at, at + size));
    at += size;
  } while (at < data.length);
  return parts;
}

function replyOf(result) {
  try {
    const reply = JSON.parse(result?.stdout);
    return reply !== null && typeof reply === "object" ? reply : null;
  } catch {
    return null;
  }
}

export function installText(status, machine) {
  const where = remoteOf(machine) ?? "this computer";
  if (!status || status.state === "ready") return null;
  if (status.state === "checking") return `Checking the agent-chat host on ${where}…`;
  if (status.state === "installing") return `Installing the agent-chat host on ${where}…`;
  const why = status.reason ? ` ${status.reason}` : "";
  if (status.error === "no-node") return `Node is not installed on ${where}.${why}`;
  if (status.error === "node-version" && !status.reason) return `Node on ${where} is too old for the agent-chat host.`;
  if (status.error === "node-version") return `The agent-chat host could not check Node on ${where}:${why}`;
  return `The agent-chat host could not be installed on ${where}: ${status.reason || status.error}`;
}

export function createInstaller({ source, root, exec, read }) {
  const confirmed = new Map();

  async function own() {
    try {
      const found = JSON.parse(text(await read(`${source}/version.json`)));
      return Number.isInteger(found?.protocol) && typeof found.version === "string" ? found : null;
    } catch {
      return null;
    }
  }

  async function installArgs(target) {
    const args = ["-e", text(await read(`${source}/install.cjs`)), target];
    for (const name of HOST_FILES) args.push(...partsOf(name, await read(`${source}/${name}`)));
    return args;
  }

  const readyOf = (machine, version) => ({ ok: true, root: machine ? REMOTE_ROOT : root, host: `${machine ? REMOTE_ROOT.slice(2) : root}/host/${version.version}/host.mjs`, version: version.version });

  async function current(machine, version) {
    const found = replyOf(await exec("node", [readyOf(machine, version).host, "version"], { on: machine }));
    return found?.protocol === version.protocol && found?.version === version.version;
  }

  async function run(machine, show) {
    const version = await own();
    if (!version) return { ok: false, error: "unreadable", reason: "version.json" };
    const ready = readyOf(machine, version);
    try {
      if (await current(machine, version)) return ready;
    } catch (error) {
      return { ok: false, error: "no-node", reason: String(error?.message ?? error) };
    }
    show({ state: "installing" });
    let args;
    try {
      args = await installArgs(ready.root);
    } catch (error) {
      return { ok: false, error: "unreadable", reason: String(error?.message ?? error) };
    }
    let result;
    try {
      result = await exec("node", args, { on: machine, timeout: INSTALL_TIMEOUT_MS });
    } catch (error) {
      return { ok: false, error: "no-reply", reason: String(error?.message ?? error) };
    }
    const reply = replyOf(result);
    if (reply?.ok === true && reply.version === version.version) return ready;
    if (reply?.ok === false && typeof reply.error === "string") return { ok: false, error: reply.error, reason: typeof reply.reason === "string" ? reply.reason : null };
    return { ok: false, error: "no-reply", reason: result?.stderr || null };
  }

  async function ensure(machine, listen) {
    const key = remoteOf(machine);
    const show = (status) => {
      if (typeof listen !== "function") return;
      try {
        listen(status);
      } catch {}
    };
    if (confirmed.has(key)) {
      show({ state: "ready" });
      return confirmed.get(key);
    }
    show({ state: "checking" });
    const outcome = await run(key, show).catch((error) => ({ ok: false, error: "failed", reason: String(error?.message ?? error) }));
    if (outcome.ok) confirmed.set(key, outcome);
    show(outcome.ok ? { state: "ready" } : { state: "failed", error: outcome.error, reason: outcome.reason ?? null });
    return outcome;
  }

  return {
    ensure,
    forget: (machine) => confirmed.delete(remoteOf(machine)),
  };
}
