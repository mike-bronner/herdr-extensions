import { HOSTED_KEY, SEEN_LABEL, TAKEOVER_KEY, TAKING_KEY, chatHost, hostedOf, takingNow, unseenTurn, withTakeover, withTaking, withoutTaking } from "./pair.js";

const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);

const said = (error) => String(error?.message ?? error);

function tryRun(io, name, args) {
  try {
    io.run(name, args);
  } catch {}
}

export async function takeTerminal(p, io) {
  const terminal = p.terminal;
  const space = listOf(io.spaces()).find((item) => listOf(item.tabs).some((tab) => tab.id === p.tab));
  if (!space) return io.notify("Herdr does not list this terminal's tab in a space, so no chat was opened.");
  if (takingNow(io.shared(TAKING_KEY), terminal, io.now())) return io.notify("A switch of this terminal to a chat already runs. Wait for its outcome.", "info");
  io.setShared(TAKING_KEY, withTaking(io.shared(TAKING_KEY), terminal, io.now()));
  const untake = () => io.setShared(TAKING_KEY, withoutTaking(io.shared(TAKING_KEY), terminal, io.now()));
  const token = io.uuid();
  const fill = listOf(io.panes()).filter((item) => item.tab === p.tab).length === 1 || Boolean(p.zoomed);
  const { pane: chat, why } = await io.split({ direction: "right", pane: p.pane, mod: "agent-chat", props: { takeover: token } });
  if (!chat) {
    io.notify(why ? `Herdr could not open a chat pane: ${why}` : "Herdr could not open a chat pane.");
    return untake();
  }
  if (fill && !listOf(io.panes()).find((item) => item.pane === chat)?.zoomed) tryRun(io, "pane.zoom", { pane: chat });
  try {
    io.run("pane.swap", { pane: chat, target: p.pane });
  } catch (error) {
    io.notify(`Herdr could not put the chat in the terminal's place: ${said(error)}. The terminal stays.`);
    if (p.zoomed) tryRun(io, "pane.zoom", { pane: p.pane });
    tryRun(io, "pane.close", { pane: chat });
    return untake();
  }
  io.setShared(TAKEOVER_KEY, withTakeover(io.shared(TAKEOVER_KEY), token, { terminal, pane: p.pane, chat, machine: space.machine ?? null, cwd: p.cwd ?? null }, io.now()));
}

export function createKeeper(io) {
  let looked = null;

  function look() {
    if (io.window()?.active !== true) return;
    const own = io.focused()?.pane;
    const p = listOf(io.panes()).find((item) => item.pane === own && item.mod === "agent-chat");
    const host = p ? chatHost(io.terminals(), hostedOf(io.shared(HOSTED_KEY), p.pane)) : null;
    const turn = unseenTurn(host);
    const key = turn === null ? null : `${host.address}:${turn}`;
    if (!key || key === looked) return;
    looked = key;
    const retry = () => { if (looked === key) looked = null; };
    Promise.resolve().then(() => io.hc(["label", host.address, `${SEEN_LABEL}=${turn}`])).then((result) => { if (result?.code !== 0) retry(); }, retry);
  }

  return {
    step() {
      look();
    },
  };
}
