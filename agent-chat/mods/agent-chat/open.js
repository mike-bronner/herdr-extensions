import { newChatPane } from "./card.js";
import { START_KEY, absolute, offerStart, takeStart } from "./launch.js";
import { HOSTED_KEY, withHosted } from "./switch.js";

export const OPEN_MS = 3000;
export const OPEN_STEP_MS = 50;

const said = (error) => String(error?.message ?? error);
const text = (value) => typeof value === "string" && value !== "";
const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const homeFolder = (folder) => folder === "~" || (typeof folder === "string" && folder.startsWith("~/") && absolute(folder.slice(1)));
export const spaceFolder = (folder) => absolute(folder) || homeFolder(folder);
const machineOf = (space) => (text(space.machine) ? space.machine : null);

export function openTarget(request, spaces, focused) {
  if (request === null || typeof request !== "object" || Array.isArray(request)) return { refused: "request" };
  const { space, folder, machine, prompt } = request;
  if ((space === undefined) === (folder === undefined)) return { refused: "request" };
  if (prompt !== undefined && !(typeof prompt === "string" && prompt.trim())) return { refused: "prompt" };
  const first = prompt === undefined ? {} : { prompt };
  if (space !== undefined) {
    const found = text(space) ? listOf(spaces).find((item) => item.id === space) : null;
    if (!found) return { refused: "space", space };
    const here = focused?.space === found.id && absolute(focused.cwd);
    return { kind: "tab", space: found.id, machine: machineOf(found), folder: here ? focused.cwd : text(found.folder) ? found.folder : null, ...first };
  }
  if (!spaceFolder(folder)) return { refused: "folder" };
  if (machine !== undefined && machine !== null && typeof machine !== "string") return { refused: "machine" };
  return { kind: "space", folder, machine: text(machine) ? machine : null, ...first };
}

export function refusedText(target) {
  if (target.refused === "space") return `Herdr does not list the space ${JSON.stringify(target.space)}, so no chat tab was opened.`;
  if (target.refused === "folder") return "The new space's folder is not an absolute path or a path under ~, so no space was opened.";
  if (target.refused === "machine") return "The new space's machine is not a machine name, so no space was opened.";
  if (target.refused === "prompt") return "The chat's first message is not text, so nothing was opened.";
  return "The request to open a chat names neither one space nor one folder, so nothing was opened.";
}

async function waitFor(io, find) {
  for (let waited = 0; ; waited += OPEN_STEP_MS) {
    const found = find();
    if (found || waited >= OPEN_MS) return found ?? null;
    await io.sleep(OPEN_STEP_MS);
  }
}

async function newSpace({ folder, machine, prompt }, io) {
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
  return { space: space.id, machine: machineOf(space), folder, prompt, terminalTab: space.tabs[0].id };
}

async function chatTab({ space, machine, folder, prompt }, io) {
  const session = io.uuid();
  const before = io.panes();
  io.setShared(START_KEY, offerStart(io.shared(START_KEY), session, prompt === undefined ? { folder } : { folder, prompt }, io.now()));
  try {
    io.run("tab.new", { space, mod: "agent-chat", props: { session, machine } });
  } catch (error) {
    io.setShared(START_KEY, takeStart(io.shared(START_KEY), session, io.now()).rest);
    return { failure: `Herdr could not open a chat tab: ${said(error)}` };
  }
  const pane = await waitFor(io, () => newChatPane(before, io.panes()));
  if (!pane) return { pane: null, session };
  io.setShared(HOSTED_KEY, withHosted(io.shared(HOSTED_KEY), io.panes(), pane, session, machine));
  return { pane, session };
}

export async function openChat({ request, io }) {
  const target = openTarget(request, io.spaces(), io.focused());
  if (target.refused) return { failure: refusedText(target) };
  const where = target.kind === "space" ? await newSpace(target, io) : target;
  if (where.failure) return where;
  const chat = await chatTab(where, io);
  if (chat.failure || !where.terminalTab) return chat;
  const tabs = listOf(listOf(io.spaces()).find((space) => space.id === where.space)?.tabs);
  if (!tabs.some((tab) => text(tab.id) && tab.id !== where.terminalTab)) return { ...chat, failure: "Herdr does not list a chat tab in the new space, so its terminal tab stays open." };
  try {
    io.run("tab.close", { id: where.terminalTab, confirmed: true });
  } catch (error) {
    return { ...chat, failure: `Herdr could not close the new space's terminal tab: ${said(error)}. The chat is open in the tab beside it.` };
  }
  return chat;
}
