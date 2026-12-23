import { newChatPane } from "./card.js";
import { START_KEY, absolute, offerStart, takeStart } from "./launch.js";
import { HOSTED_KEY, withHosted } from "./switch.js";

export const OPEN_MS = 3000;
export const OPEN_STEP_MS = 50;
export const DRAFTS_KEY = "agent-chat.drafts";

const said = (error) => String(error?.message ?? error);
const text = (value) => typeof value === "string" && value !== "";
const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const homeFolder = (folder) => folder === "~" || (typeof folder === "string" && folder.startsWith("~/") && absolute(folder.slice(1)));
export const spaceFolder = (folder) => absolute(folder) || homeFolder(folder);
const machineOf = (space) => (text(space.machine) ? space.machine : null);

const shapes = ["space", "folder", "pane"];

function tabTarget(found, focused) {
  const here = focused?.space === found.id && absolute(focused.cwd);
  return { space: found.id, machine: machineOf(found), folder: here ? focused.cwd : text(found.folder) ? found.folder : null };
}

export function openTarget(request, spaces, focused, panes = [], drafts = {}) {
  if (request === null || typeof request !== "object" || Array.isArray(request)) return { refused: "request" };
  const { space, folder, machine, prompt, account, pane, draft } = request;
  if (draft !== undefined) {
    if (draft !== true || Object.keys(request).length !== 1) return { refused: "request" };
    const active = listOf(spaces).find((item) => item.active === true && text(item.id));
    return active ? { kind: "tab", space: active.id, draft: true } : { kind: "space", folder: "~", machine: null, draft: true };
  }
  if (shapes.filter((shape) => request[shape] !== undefined).length !== 1) return { refused: "request" };
  if (prompt !== undefined && !(typeof prompt === "string" && prompt.trim())) return { refused: "prompt" };
  if (account !== undefined && !absolute(account)) return { refused: "account" };
  const first = { ...(prompt === undefined ? {} : { prompt }), ...(account === undefined ? {} : { account }) };
  if (pane !== undefined) {
    const found = text(pane) && drafts?.[pane] === true ? listOf(panes).find((item) => item.pane === pane && item.mod === "agent-chat") : null;
    const tab = found?.tab;
    const space = text(tab) ? listOf(spaces).find((item) => listOf(item.tabs).some((entry) => entry.id === tab)) : null;
    if (!space) return { refused: "pane", pane };
    return { kind: "pane", pane, ...tabTarget(space, focused), ...first };
  }
  if (space !== undefined) {
    const found = text(space) ? listOf(spaces).find((item) => item.id === space) : null;
    if (!found) return { refused: "space", space };
    return { kind: "tab", ...tabTarget(found, focused), ...first };
  }
  if (!spaceFolder(folder)) return { refused: "folder" };
  if (machine !== undefined && machine !== null && typeof machine !== "string") return { refused: "machine" };
  return { kind: "space", folder, machine: text(machine) ? machine : null, ...first };
}

export function refusedText(target) {
  if (target.refused === "space") return `Herdr does not list the space ${JSON.stringify(target.space)}, so no chat tab was opened.`;
  if (target.refused === "pane") return `The pane ${JSON.stringify(target.pane)} is not a New chat pane that Herdr lists in a space, so no chat was opened in its place.`;
  if (target.refused === "folder") return "The new space's folder is not an absolute path or a path under ~, so no space was opened.";
  if (target.refused === "machine") return "The new space's machine is not a machine name, so no space was opened.";
  if (target.refused === "prompt") return "The chat's first message is not text, so nothing was opened.";
  if (target.refused === "account") return "The chat's Claude account is not an absolute folder, so nothing was opened.";
  return "The request to open a chat names neither one space, one folder nor one pane, so nothing was opened.";
}

async function waitFor(io, find) {
  for (let waited = 0; ; waited += OPEN_STEP_MS) {
    const found = find();
    if (found || waited >= OPEN_MS) return found ?? null;
    await io.sleep(OPEN_STEP_MS);
  }
}

async function newSpace({ kind, ...target }, io) {
  const { folder, machine } = target;
  const before = new Set(listOf(io.spaces()).map((space) => space.id));
  try {
    io.run("space.new", { folder, machine: machine ?? "" });
  } catch (error) {
    return { failure: `Herdr could not open a space for ${folder}: ${said(error)}` };
  }
  const space = await waitFor(io, () => {
    const added = listOf(io.spaces()).filter((item) => !before.has(item.id));
    return added.length === 1 && text(listOf(added[0].tabs)[0]?.id) ? added[0] : null;
  });
  if (!space) return { failure: `Herdr did not show the new space for ${folder}, so no chat was opened.` };
  return { ...target, space: space.id, machine: machineOf(space), terminalTab: space.tabs[0].id };
}

function draftTab({ space, terminalTab }, io) {
  try {
    io.run("tab.new", { space, mod: "agent-chat", props: terminalTab ? { draft: true, madeSpace: true } : { draft: true } });
  } catch (error) {
    return { failure: `Herdr could not open a New chat tab: ${said(error)}` };
  }
  return { draft: true };
}

async function chatTab({ space, machine, folder, prompt, account, pane: replaced }, io) {
  const session = io.uuid();
  const before = io.panes();
  const start = { folder, ...(prompt === undefined ? {} : { prompt }), ...(account === undefined ? {} : { account }) };
  io.setShared(START_KEY, offerStart(io.shared(START_KEY), session, start, io.now()));
  try {
    if (replaced) io.run("pane.split", { direction: "right", pane: replaced, mod: "agent-chat", props: { session, machine } });
    else io.run("tab.new", { space, mod: "agent-chat", props: { session, machine } });
  } catch (error) {
    io.setShared(START_KEY, takeStart(io.shared(START_KEY), session, io.now()).rest);
    return { failure: `Herdr could not open a chat ${replaced ? "pane" : "tab"}: ${said(error)}` };
  }
  const pane = await waitFor(io, () => newChatPane(before, io.panes()));
  if (!pane && replaced) {
    const offer = takeStart(io.shared(START_KEY), session, io.now());
    if (offer.start) {
      io.setShared(START_KEY, offer.rest);
      return { failure: "Herdr did not show the chat pane in time, so no chat was started and the New chat pane stays." };
    }
  }
  if (pane) io.setShared(HOSTED_KEY, withHosted(io.shared(HOSTED_KEY), io.panes(), pane, session, machine));
  if (!replaced) return { pane, session };
  try {
    io.run("pane.close", { pane: replaced });
  } catch (error) {
    return { pane, session, failure: `Herdr could not close the New chat pane: ${said(error)}. The chat is open beside it.` };
  }
  return { pane, session };
}

export async function openChat({ request, io }) {
  const target = openTarget(request, io.spaces(), io.focused(), io.panes(), io.shared(DRAFTS_KEY));
  if (target.refused) return { failure: refusedText(target) };
  const where = target.kind === "space" ? await newSpace(target, io) : target;
  if (where.failure) return where;
  const chat = where.draft ? draftTab(where, io) : await chatTab(where, io);
  if (chat.failure || !where.terminalTab) return chat;
  const tabs = listOf(listOf(io.spaces()).find((space) => space.id === where.space)?.tabs);
  if (!tabs.some((tab) => text(tab.id) && tab.id !== where.terminalTab)) return { ...chat, failure: `Herdr does not list ${where.draft ? "the New chat tab" : "a chat tab"} in the new space, so its terminal tab stays open.` };
  try {
    io.run("tab.close", { id: where.terminalTab, confirmed: true });
  } catch (error) {
    return { ...chat, failure: `Herdr could not close the new space's terminal tab: ${said(error)}. The ${where.draft ? "New chat pane" : "chat"} is open in the tab beside it.` };
  }
  return chat;
}
