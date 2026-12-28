import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle, Scrollbar, Textarea, TextareaState, TextView } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, hc, home, layout, machines, nextCommand, notify, openOverlay, panes, pickFiles, props, readTextFile, run, setShared, settings, shared, spaces, terminals, theme, watchFolder, window, writeTextFile } from "herdr";
import { exists, mkdir, readFile, readdir, unlink, writeFile } from "fs/promises";
import { Buffer } from "buffer";
import { WebSocket } from "websocket";
import { createHash, randomUUID } from "crypto";
import { attach, chipKey, chipStep, detach, fileName, filesKey, saveFiles, savedFiles, withPaths } from "./attach.js";
import { outcomeOf, replyOf } from "./asked.js";
import { MEASURE_WAIT_MS, SLIDE_MS, answerOf, answered, cardKey, cardStep, chatPane, finish, freshSlide, freshState, hiddenQuestion, lastOpen, newChatPane, slideHeight, slideStep, stillOpen, stopOf, stops, tabbed, tabOf, toTab, typed, unsentWhy, withoutCards } from "./card.js";
import { createInstaller, installText } from "./install.js";
import { START_KEY, START_MS, UUID, absolute, chatText, createStarting, endText, launchChat, offerStart, resumable, resumeChat, resumeText, sessionOf, startingText, takeStart, unsentList, unsentShown } from "./launch.js";
import { DECLINED_KEY, HOSTED_KEY, RESUME_KEY, SWITCHING_KEY, SWITCHING_MS, SWITCH_KEY, SWITCH_MS, SWITCH_STEP_MS, TAKEOVER_KEY, TAKING_KEY, TAKING_LINGER_MS, backText, claudeBack, closeTerminal, hostPid, hostedElsewhere, hostedPane, hostGone, retaking, selfHosted, sessionHeld, strandedText, switchNote, switchTerminal, switchText, switchToChat, switchToTerminal, switchingNow, takeSwitch, takeTakeover, takeoverText, tookOver, withHosted, withSwitching, withoutSwitching, withoutTaking } from "./switch.js";
import { agoText, claudeState, continueTarget, continueText, findSession, promptLine, startOf } from "./continue.js";
import { DRAFTS_KEY, openChat } from "./open.js";
import { NEW_DRAFT_KEY, OPEN_OVERLAY, PROJECTS_KEY, PROJECT_FINDER, REFRESH_OVERLAY, accountName, listNote, matchingAccounts, matchingProjects, newChatRequest, ownPlace, projectAccounts, projectKey, projectName, projectsOf } from "./newchat.js";
import { commandOf, createOutbox, deliver, sendNowCommand, unqueueCommand } from "./outbox.js";
import { CONFIRM_MODES, EFFORTS, MODES, controlCommand, createControls, effortLabel, effortOf, effortShort, modeLabel, modelsOf, shownModel } from "./controls.js";
import { ANSWER_WAIT_MS, CONFIRM_MS, answerCommand, approvalCommand, askerOf, cancelCommand, createRequests } from "./requests.js";
import { approvalStep, approvalStops, freshApproval, withNote } from "./approval.js";
import { BEAT_MS, hostRunning, keepReading, streamSink } from "./source.js";
import { createTrace, quiet } from "./trace.js";
import { upgradeDue } from "./upgrade.js";
import { EMPTY_KEY, SWEEP_MS, sweep } from "./sweep.js";
import { createKeeper } from "./keeper.js";
import { HEADER_MS, createHeader } from "./header.js";
import { HANDBACK_MS } from "./pair.js";
import { agentLine, createTasks, sessionAgents, sessionCrew, sessionHeading } from "./tasks.js";
import { liveLine } from "./doing.js";
import { createStream } from "./stream.js";
import { PUMP_MS, createPump } from "./pump.js";
import { STARTING_LIST, endsSession, isCommandsChanged, matching, menuQuery, menuShown, provisionalList, readCommands, sessionCommands, unsupportedOf } from "./commands.js";
import { Blocks } from "./blocks.js";
import { COMPOSE_ROWS, afterEnter, boxKey, draftKey, sendButton, usageShown } from "./composer.js";
import { FOLDER, createPreviews } from "./preview.js";
import { gitFacts, linkable, panelKey, plain, sessionFacts, statFacts } from "./session.js";
import { REFRESH_MS, fleeting, keepFiles, lostNote, refreshKept } from "./keep.js";
import { FIT, pan, placed, toggle, viewerHint, viewerKey, wheelStep, zoomable } from "./viewer.js";
import { CREW_ROWS, NO_COST, PICTURE, PREVIEWS, THUMB, WINDOW, allot, atEnd, bounded, bubbleOf, callState, codeFence, codeType, costText, detailView, duration, failureOf, fenced, fills, folded, follow, iconOf, imagePaths, indexOf, inert, keyAction, literal, literalLines, outputView, palette, pieces, ranState, ranWith, rawOf, rows, say, statusText, step, tokenText, tookText, windowStart } from "./panel.js";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const CLOCK_MS = 1000;
const SETTLE_MS = 120;
const SPLIT_MS = 500;
const SPLIT_STEP_MS = 50;
const FOCUS_AGAIN_MS = 600;
const PROJECT_ROW = 30;
const DRAFT_WIDTH = 640;
const DRAFT_ROWS = 8;
const CREW_ROW_HEIGHT = 22;
const CREW_NAME_WIDTH = 140;
const CREW_PAD = 6;
const CREW_TOKENS_WIDTH = 76;
const CREW_COST_WIDTH = 52;
const CREW_RAN_WIDTH = 56;
const COST_TIP = "Estimate of the tokens shown at Claude Code's cost per token for this model:";
const SPENT_TIP = "Estimate: this agent's spend over its whole run, each turn's tokens at Claude Code's cost per token for its model.";
const MEASURE = 620;
const COPIED_MS = 1500;
const DRAG_SLOP = 4;
const CHIP = 64;
const CHIP_NAME_WIDTH = 120;
const FILE_ICON = "mods/agent-chat/file.svg";
const PAPERCLIP_ICON = "mods/agent-chat/paperclip.svg";
const CLEAR_ICON = "mods/agent-chat/x.svg";
const SEND_ICONS = { Send: "mods/agent-chat/arrow-up.svg", Queue: "mods/agent-chat/clock.svg", Stop: "mods/agent-chat/square.svg" };
const CONTROL_ICONS = { model: "mods/agent-chat/bot.svg", effort: "mods/agent-chat/sparkles.svg", mode: "mods/agent-chat/shield.svg" };
const CHEVRON_ICON = "mods/agent-chat/chevron-down.svg";
const BRANCH_ICON = "mods/agent-chat/git-branch.svg";
const LATEST_ICON = "mods/agent-chat/arrow-down.svg";
const SESSION_ICON = "mods/agent-chat/info.svg";
const SESSION_WIDTH = 320;
const CARD_SHADOW_ROOM = 16;
const CARD_GAP = 8;
const CARD_PAD = 10;
const SHAPE_RADIUS = 12;
const CARD_TUCK = SHAPE_RADIUS;
const END_GAP = 20;
const PILL_GAP = 8;
const SLIDE_SLACK_MS = 16;
const DOCK_SHADOW_ROWS = 4;
const DOCK_SHADOW_ALPHA = 0x1a;
const DOCK_SHADOW = Array.from({ length: DOCK_SHADOW_ROWS }, (_v, n) => `#000000${Math.round(DOCK_SHADOW_ALPHA * ((n + 1) / DOCK_SHADOW_ROWS) ** 2).toString(16).padStart(2, "0")}`);
const SESSION_LABEL_WIDTH = 64;
const OPEN_MS = 10000;
const PR_STATES = { OPEN: "Open", CLOSED: "Closed", MERGED: "Merged" };
const ringIcon = (step) => `mods/agent-chat/ring-${step}.svg`;
const icon = (name) => `mods/agent-chat/${name}.svg`;
const disclosure = (open) => icon(open ? "chevron-down" : "chevron-right");
const MARK_ICONS = { done: icon("check"), error: icon("x"), failed: icon("x"), waiting: icon("circle-question-mark"), interrupted: icon("minus"), background: icon("clock") };
const markIcon = (status) => MARK_ICONS[status] ?? MARK_ICONS.done;
const CALL_MARK = 10;
const markColor = (t, status, other) => (status === "done" ? t.ok : status === "error" || status === "failed" ? t.blocked : status === "interrupted" ? t.dim : other);
const agentMark = (t, id, status) => (status === "running" ? div().flex_none().w(10).text_color(t.working).frames(SPINNER, 90)
  : div().id(`${id}-mark`).flex_none().child(svg(markIcon(status)).size(10).text_color(markColor(t, status, t.blocked))).when(status === "done", (el) => el.accessibility_label("done")));
const COMPOSE_HINT = "Message Claude Code…";
const SCROLLBAR_WIDTH = 12;
const COMPOSE_PAD = 4;
const COMPOSE_TEXT = 14;
const COMPOSE_LINE = "20px";
const SEND_TIPS = { Send: "Send · Enter", Queue: "Queue · Enter", Stop: "Stop · x in the chat" };
const MENU_CONTEXT = "AgentChatCommands";
const MENU_ACTIONS = { up: "agent_chat_menu_up", down: "agent_chat_menu_down", pick: "agent_chat_menu_pick", close: "agent_chat_menu_close" };
const MENU_KEYS = { up: "up", "ctrl-p": "up", down: "down", "ctrl-n": "down", tab: "pick", escape: "close" };
const MENU_BINDINGS = Object.entries(MENU_KEYS).map(([keystroke, act]) => ({ keystroke, action: MENU_ACTIONS[act], context: `${MENU_CONTEXT} > Input` }));
const BLOCK_KEYS = {
  up: { context: "AgentChatBlockUp", action: "agent_chat_block_up" },
  down: { context: "AgentChatBlockDown", action: "agent_chat_block_down" },
  backspace: { context: "AgentChatBlockBack", action: "agent_chat_block_back" },
};
const BLOCK_BINDINGS = Object.entries(BLOCK_KEYS).map(([keystroke, { context, action }]) => ({ keystroke, action, context: `${context} > Input` }));

const NOT_SENT = {
  detached: "the chat is not attached to its host",
  empty: "there is no command after the !",
  "too-long": "the message is too long for the host",
  "queue-full": "too many messages wait already, so send this one once some are taken",
  "bad-command": "the host could not read the command",
  "missing-path": "these files do not exist on the host's machine",
  "no-host": "the host's folder is gone",
  ended: "the session has ended",
  protocol: "the host speaks another protocol version",
  unreadable: "the host could not read the command file",
  "write-failed": "the command file could not be written",
  "send-failed": "the send to the remote machine failed",
  claude: "Claude Code refused it",
  upgrading: "the agent-chat host restarts on the current version",
  "unknown-qid": "the queue no longer holds it",
  "already-taken": "Claude already took it",
};

function heldFailure(held, act) {
  const [done, again] = act === "resume" ? ["it was not resumed", "Resume again"] : ["no new chat was started", "Try New chat again"];
  if (held.failure === "busy") return { error: "switch", reason: `A switch of this session to a terminal has not reported its end, so ${done}. ${again} once that switch ends, or after ${SWITCHING_MS / 60000} minutes.` };
  if (held.failure === "terminal") return { error: "switch", reason: `Terminal ${held.address} runs this session's Claude Code, so ${done}. Close that terminal first.` };
  return { error: "switch", reason: `Herdr could not check whether a terminal runs this session, so ${done}: ${held.reason}` };
}

function sentNowText({ working, card }) {
  if (!working) return "Sent now. It starts a new turn.";
  return card ? "Sent now, without stopping the turn. Claude takes it once the open card is answered and its step ends." : "Sent now, without stopping the turn. Claude takes it after its current step.";
}

function pendingText({ state, why, missing, paused, now, rushing, rushWhy, cancelling }, turn) {
  if (state === "starting") return "Waiting for Claude Code to start. It goes out once Claude Code is ready.";
  if (state === "sending") return "Sending…";
  if (state === "queued" && rushing) return "Sending now…";
  if (state === "queued" && cancelling) return "Cancelling…";
  if (state === "queued") {
    const failed = rushWhy ? `Not sent now: ${NOT_SENT[rushWhy] ?? rushWhy}. ` : "";
    return `${failed}${paused ? "Queued. The queue is paused after a stop, so it goes out with your next message." : "Queued. It goes to Claude when the current turn ends."}`;
  }
  if (state === "sent" && now) return sentNowText(turn);
  if (state === "sent") return "Sent. Waiting for Claude to take it.";
  if (state === "running") return "Running…";
  if (state === "waiting") return "Waiting for the running ! line to finish.";
  if (state === "withdrawn") return "Withdrawn. Claude did not take this message.";
  if (state === "cancelled") return "Cancelled. Claude did not get this message.";
  const files = missing?.length ? `: ${missing.join(", ")}` : "";
  return `Not sent: ${NOT_SENT[why] ?? why}${files}.`;
}

const stillQueued = (pending) => pending?.state === "queued" && !pending.rushing && !pending.cancelling;

const textOf = (value) => (typeof value === "string" && value ? value : undefined);

const CONTROL_COMMANDS = { model: "set_model", mode: "set_permission_mode", effort: "set_effort" };

const CONTROL_NAMES = { set_model: "Model", set_permission_mode: "Permission mode", set_effort: "Effort" };

const MODE_WARNINGS = {
  bypassPermissions: "Bypass permissions lets Claude run every tool without asking you, including commands that change or delete files.",
  dontAsk: "Don't ask refuses every tool call that your settings do not already allow, and never asks you.",
};

const NO_OPTIONS = { model: "This session offers no models.", effort: "The current model lists no effort levels." };

const stoppedNote = (kept) => (kept ? `Stopped. Claude Code keeps ${kept === 1 ? "1 sent message" : `${kept} sent messages`} for its next turn.` : "Stopped.");

const terminalOnly = (name) => `/${name} does not run in the chat. Run it in Claude Code in a terminal.`;

const priced = (text) => Boolean(text) && text !== NO_COST;
const spentTip = (line) => [priced(line.spent) && SPENT_TIP, priced(line.cost) && `${COST_TIP} ${line.cost}.`].filter(Boolean).join(" ");
const within = (event) => {
  const { x, y } = event?.local_position ?? {};
  const { width, height } = event?.bounds ?? {};
  return x >= 0 && y >= 0 && x <= width && y <= height;
};

const column = () => v_flex().w_full().max_w(MEASURE).mx_auto().min_w(0);

const copySelected = (selection, cx) => {
  const text = say(selection?.text);
  if (text.trim() && settings()?.copy_on_select !== false) cx.write_to_clipboard(text);
};

const prose = (id, markdown, size) => TextView.markdown(id, inert(markdown)).raw_html(false).on_link_click(() => {})
  .text_size(size).w_full().min_w(0).scrollable(false).selectable(true).on_selection_change(copySelected);

const plainText = (id, text, size) => prose(id, literal(say(text)), size);

const markRuns = (lines) => lines.reduce((runs, line) => {
  if (runs.at(-1)?.mark === line.mark) runs.at(-1).lines.push(line);
  else runs.push({ mark: line.mark, lines: [line] });
  return runs;
}, []);

const shownAs = (card) => (card.unreadable ? `${card.id}?` : card.id);

const SKIPPED_NOTE = "One entry of this chat could not be shown, so the chat went on after it.";

const CLOSED = {
  lost: (what) => `Another chat pane answered this ${what} first, so Claude did not get your answer.`,
  elsewhere: (what) => `Another chat pane answered Claude's ${what}.`,
  withdrawn: (what) => `Claude withdrew its ${what} before it was answered.`,
  "host-ended": (what) => `Claude's ${what} closed because the host ended.`,
  unknown: (what) => `The host no longer has this ${what} open, so its card closed.`,
};

const asked = (card) => (card?.kind === "permission" ? "permission request" : "question");

const freshCard = (card) => (card.kind !== "permission" ? freshState(card) : freshApproval());

const imagesOf = (item) => (Array.isArray(item.images) ? item.images.filter(Boolean) : []);

const storage = () => (typeof localStorage === "undefined" ? null : localStorage);

function readDraft(key) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function saveDraft(key, text) {
  try {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {}
}

let installer = null;

const installerOf = () => (installer ??= createInstaller({
  source: `${appHome()}/mods/agent-chat/host`,
  root: `${appHome()}/agent-chat`,
  exec: (command, args, options) => exec(command, args, options),
  read: (path) => readFile(path),
}));

function previewsOf() {
  return createPreviews({
    root: `${appHome()}/${FOLDER}`,
    exec: (command, args, options) => exec(command, args, options),
    exists: (path) => exists(path),
    read: (path) => readFile(path),
    write: (path, bytes) => writeFile(path, bytes),
    unlink: (path) => unlink(path),
    mkdir: (path) => mkdir(path, { recursive: true }),
    decode: (data) => Buffer.from(data, "base64"),
    hash: (value) => createHash("sha256").update(value).digest("hex").slice(0, 32),
    now: () => Date.now(),
  });
}

async function split(args, sleep) {
  const before = panes();
  try {
    run("pane.split", args);
  } catch (error) {
    return { pane: null, why: String(error?.message ?? error) };
  }
  for (let waited = 0; ; waited += SPLIT_STEP_MS) {
    const pane = newChatPane(before, panes());
    if (pane || waited >= SPLIT_MS) return { pane, why: null };
    await sleep(SPLIT_STEP_MS);
  }
}

const untake = (terminal) => setShared(TAKING_KEY, withoutTaking(shared(TAKING_KEY), terminal, Date.now()));

function retake(terminal) {
  const kept = retaking(shared(TAKING_KEY), terminal, Date.now());
  if (kept) setShared(TAKING_KEY, kept);
}

function decline(terminal) {
  const kept = retaking(shared(DECLINED_KEY), terminal, Date.now());
  if (kept) setShared(DECLINED_KEY, kept);
}

const undecline = (terminal) => setShared(DECLINED_KEY, withoutTaking(shared(DECLINED_KEY), terminal, Date.now()));

function parkTerminal(terminal) {
  try {
    run("terminal.park", { terminal });
  } catch (error) {
    notify({ title: "Agent chat", body: `Herdr could not put the terminal away: ${String(error?.message ?? error)}. The terminal and the chat both stay open.`, level: "error" });
  }
}

const splitFailed = (why) => notify({ title: "Agent chat", body: why ? `Herdr could not open a chat pane: ${why}` : "Herdr could not open a chat pane.", level: "error" });

async function startBeside({ pane, session, machine, start }, sleep) {
  setShared(START_KEY, offerStart(shared(START_KEY), session, start, Date.now()));
  const { pane: opened, why } = await split({ direction: "right", pane, mod: "agent-chat", props: { session, machine } }, sleep);
  if (why) setShared(START_KEY, takeStart(shared(START_KEY), session, Date.now()).rest);
  if (opened) setShared(HOSTED_KEY, withHosted(shared(HOSTED_KEY), panes(), opened, session, machine));
  return { pane: opened, why };
}

function openWith(request, sleep) {
  const io = { spaces: () => spaces(), panes: () => panes(), focused: () => focused(), run: (name, args) => run(name, args), shared: (key) => shared(key), setShared: (key, value) => setShared(key, value), sleep, now: () => Date.now(), uuid: () => randomUUID() };
  return openChat({ request, io }).catch((error) => ({ failure: `Herdr could not open the chat: ${String(error?.message ?? error)}` }));
}

export const blockCopy = (p) => p?.housekeeping === true && typeof p.pane !== "string" && !p.overlay;

export default class AgentChat extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (blockCopy(p)) return this.keepHouse(cx);
    if (!p.overlay && !checking()) {
      this.sweepHosts(cx);
      this.publishHeader(props()?.pane, cx);
    }
    if (p.draft === true && !p.overlay) return this.openDraft(cx);
    this.launcher = Boolean(p.overlay);
    if (this.launcher) {
      if (p.open === undefined && p.continue === undefined) return closeOverlay(p.overlay);
      if (checking()) return;
      if (p.open !== undefined) return this.openNew(p.overlay, p.open, cx);
      this.openContinue(p.overlay, p.continue, cx);
      return;
    }
    this.h = cx.focus_handle();
    this.panelFocus = cx.focus_handle();
    this.panel = null;
    this.scroll = ScrollHandle.new();
    this.state = { selected: null, follow: true, shown: WINDOW, open: new Map(), raw: new Set() };
    this.feed = null;
    this.list = [];
    this.seen = -1;
    this.reveal = null;
    this.stick = { pinned: true, y: null, view: null, content: null };
    this.toEnd = true;
    this.asked = false;
    this.view = FIT;
    this.viewBox = null;
    this.home = home();
    this.cards = [];
    this.slide = freshSlide();
    this.trace = quiet;
    this.unmeasured = null;
    this.unsized = null;
    this.lift = 0;
    this.tuck = 0;
    this.stageHeight = 0;
    this.answeredHere = [];
    this.answers = new Map();
    this.active = null;
    this.zone = "feed";
    this.typing = null;
    this.input = InputState.new({ placeholder: "Type your own answer" });
    this.input.on("change", (_e, cx) => this.edited(cx));
    this.input.on("submit", (_e, cx) => this.endTyping(cx, true, true));
    this.input.on("blur", (_e, cx) => this.endTyping(cx, false, false));
    const session = sessionOf(p);
    if (session) return this.openChat(session, cx);
    if (UUID.test(p.takeover ?? "")) this.openTakeover(p.takeover, cx);
  }

  sweepHosts(cx) {
    let seen = new Map();
    const io = { own: () => props()?.pane, terminals: () => terminals(), panes: () => panes(), machines: () => machines(), shared: (key) => shared(key), setShared: (key, value) => setShared(key, value), hc: (args) => hc(args), now: () => Date.now() };
    cx.timer.every(SWEEP_MS, () => {
      if (this.closed) return;
      this.recordSelf();
      seen = sweep(seen, io);
    });
  }

  herdrIo() {
    return { panes: () => panes(), terminals: () => terminals(), spaces: () => spaces(), focused: () => focused(), window: () => window(), layout: () => layout(), shared: (key) => shared(key), setShared: (key, value) => setShared(key, value), hc: (args) => hc(args), exec: (command, args, options) => exec(command, args, options), run: (name, args) => run(name, args), notify: (body, level = "error") => notify({ title: "Agent chat", body, level }), uuid: () => randomUUID(), now: () => Date.now() };
  }

  pumpOn(cx) {
    if (this.pump) return this.pump;
    this.pump = createPump(() => Date.now());
    this.pumping = cx.timer.every(PUMP_MS, (cx) => {
      if (this.pump.idle()) return this.pumping.cancel();
      this.revive();
      this.pump.run(cx, (error) => this.trace?.anomaly("threw", { pass: "view", error: String(error?.message ?? error), stack: String(error?.stack ?? "") }));
    });
    return this.pump;
  }

  revive() {
    try {
      this.source?.pulse(Date.now());
    } catch (error) {
      this.trace?.anomaly("threw", { pass: "revive", error: String(error?.message ?? error), stack: String(error?.stack ?? "") });
    }
  }

  splitter(cx) {
    const pump = this.pumpOn(cx);
    const asks = [];
    let wake = null;
    cx.spawn(async () => {
      for (;;) {
        while (!asks.length) await new Promise((resolve) => {
          wake = resolve;
        });
        const { args, done } = asks.shift();
        done(pump.hold(() => split(args, (ms) => pump.sleep(ms))));
      }
    });
    return (args) => new Promise((done) => {
      asks.push({ args, done });
      wake?.();
      wake = null;
    });
  }

  publishHeader(own, cx) {
    if (own !== null && (typeof own !== "string" || own === "")) return;
    this.splits ??= this.splitter(cx);
    this.header = createHeader({ ...this.herdrIo(), split: this.splits }, own);
    cx.timer.every(HEADER_MS, () => {
      if (!this.closed) this.header.step();
    });
  }

  keepHouse(cx) {
    this.block = true;
    if (checking()) return;
    this.splits ??= this.splitter(cx);
    const keeper = createKeeper({ ...this.herdrIo(), split: this.splits });
    this.publishHeader(null, cx);
    cx.timer.every(HANDBACK_MS, () => {
      if (!this.closed) keeper.step();
    });
    let seen = new Map();
    const io = { own: () => null, block: () => true, terminals: () => terminals(), panes: () => panes(), machines: () => machines(), shared: (key) => shared(key), setShared: (key, value) => setShared(key, value), hc: (args) => hc(args), now: () => Date.now() };
    cx.timer.every(SWEEP_MS, () => {
      if (!this.closed) seen = sweep(seen, io);
    });
  }

  recordSelf() {
    const { pane: own, takeover } = props() ?? {};
    if (typeof own !== "string" || own === "") return;
    if (this.drafting) {
      if (shared(DRAFTS_KEY)?.[own] !== true) this.listMark(DRAFTS_KEY, true);
      return;
    }
    if (!this.chat) {
      if (this.takeoverEnded() && shared(EMPTY_KEY)?.[own] !== true) this.listMark(EMPTY_KEY, true);
      return;
    }
    const next = selfHosted(shared(HOSTED_KEY), panes(), own, this.chat.id, this.chat.machine, UUID.test(takeover ?? "") ? takeover : null);
    if (next) setShared(HOSTED_KEY, next);
  }

  async hostSelf(session) {
    const own = props()?.pane;
    if (typeof own !== "string" || own === "") return;
    for (let waited = 0; waited < START_MS && !this.closed; waited += SPLIT_STEP_MS) {
      if (chatPane(panes(), own)) {
        const next = selfHosted(shared(HOSTED_KEY), panes(), own, session.id, session.machine);
        if (next) setShared(HOSTED_KEY, next);
        return;
      }
      await this.pump.sleep(SPLIT_STEP_MS);
    }
  }

  makeComposer(key, cx) {
    this.keeping = {
      root: `${appHome()}/${FOLDER}`,
      exec: (command, args, options) => exec(command, args, options),
      exists: (path) => exists(path),
      read: (path) => readFile(path),
      write: (path, bytes) => writeFile(path, bytes),
      mkdir: (path) => mkdir(path, { recursive: true }),
      hash: (value) => createHash("sha256").update(value).digest("hex").slice(0, 16),
    };
    this.draft = draftKey(key);
    const saved = readDraft(this.draft);
    this.filesAt = filesKey(key);
    this.files = savedFiles(this.filesAt, storage());
    this.filesFocus = cx.focus_handle();
    this.chipAt = null;
    this.hovered = null;
    this.compose = { now: saved, stopping: false, note: null };
    this.composing = false;
    this.menu = { query: null, at: 0, shut: null };
    this.box = new Blocks((value, part) => this.composeState(value, part), saved);
    if (checking()) return;
    try {
      cx.bind_keys([...MENU_BINDINGS, ...BLOCK_BINDINGS]);
    } catch {}
  }

  composeState(value, part) {
    const state = TextareaState.new({ value });
    state.set_auto_grow(...COMPOSE_ROWS);
    if (part.kind === "code") state.set_soft_wrap(false);
    const live = () => this.box.parts.includes(part);
    state.on("change", (_e, cx) => {
      if (!live()) return;
      this.box.seen(part);
      if (part === this.box.current()) this.box.mark();
      this.track();
      this.menuChanged(cx);
      const mark = this.box.opening(part);
      if (mark) this.pump?.later((cx) => this.openBlock(part, mark, cx));
      else if (this.box.folded(part)) this.pump?.later((cx) => this.unfoldBlocks(part, cx));
      else if (this.box.shell()) this.pump?.later((cx) => this.plainBox(cx));
      cx.notify();
    });
    state.on("submit", (e) => {
      const shift = Boolean(e?.shift);
      const cut = part.cut;
      const pressed = live() ? this.box.press(part, shift || part.kind === "code") : null;
      this.pump?.later((cx) => {
        if (part.enter === pressed) part.enter = null;
        if (!live() || part.cut !== cut) return;
        this.box.seen(part);
        this.track();
        this.enter(cx, part, shift);
      });
    });
    state.on("focus", (_e, cx) => {
      this.box.onFocus(part, true);
      if (part === this.box.current()) this.box.mark();
      this.composing = this.box.inside;
      cx.notify();
    });
    state.on("blur", (_e, cx) => {
      this.box.onFocus(part, false);
      this.composing = this.box.inside;
      cx.notify();
    });
    return state;
  }

  openBlock(part, mark, cx) {
    if (!this.box.open(part, mark)) return;
    this.track();
    this.menuChanged(cx);
    cx.notify();
  }

  unfoldBlocks(part, cx) {
    if (!this.box.unfold(part)) return;
    this.track();
    cx.notify();
  }

  plainBox(cx) {
    if (!this.box.plain()) return false;
    this.track();
    cx.notify();
    return true;
  }

  blockBack(cx) {
    const part = this.box.current();
    if (this.box.drop()) {
      this.track();
      this.menuChanged(cx);
    } else if (this.box.erase()) {
      this.box.seen(part);
      this.box.mark();
      this.track();
      this.menuChanged(cx);
    }
    cx.notify();
  }

  blockMove(step, cx) {
    this.blockTaken = true;
    if (["pass", "watch"].includes(this.box.step(step))) this.box.row(step);
    cx.notify();
  }

  blockKeyUp(event, cx) {
    const step = { up: -1, down: 1 }[event?.keystroke];
    const taken = this.blockTaken;
    this.blockTaken = false;
    if (step && !taken && this.box.still() && this.box.collapsed() && this.box.edge(step) === "watch" && this.box.leave(this.box.current(), step)) cx.notify();
    this.blockSync(cx);
  }

  blockSync(cx) {
    this.box.mark();
    const { up, down } = this.box.keys();
    if (up !== this.blockKeys?.up || down !== this.blockKeys?.down) cx.notify();
  }

  openChat(session, cx, listed = false) {
    this.chat = { ...session, install: null, starting: false, failure: null, attached: false, end: null };
    this.parts = new WeakMap();
    this.views = new WeakMap();
    this.previews = previewsOf();
    this.from = randomUUID();
    this.outbox = null;
    this.controls = null;
    this.models = [];
    this.initMode = null;
    this.picker = null;
    this.confirming = null;
    this.makeComposer(session.id, cx);
    this.known = sessionCommands();
    this.commands = null;
    this.disk = null;
    this.diskRead = null;
    if (checking()) return;
    cx.timer.every(REFRESH_MS, (cx) => cx.spawn(async () => this.refreshKept()));
    cx.timer.every(CLOCK_MS, (cx) => this.clock(cx));
    const pump = this.pumpOn(cx);
    cx.spawn(async () => {
      await this.refreshKept();
      if (this.closed) return;
      return this.previews.serve(() => pump.mark(), (ms) => pump.sleep(ms), () => !this.closed);
    });
    cx.spawn(async () => {
      await pump.sleep(0);
      for (;;) {
        const command = await nextCommand();
        if (command === "switch") pump.later((cx) => this.switchAsked(cx));
        if (command === "resume") pump.later((cx) => this.resumeAsked(cx));
      }
    });
    this.pump.later((cx) => {
      const { start, rest } = takeStart(shared(START_KEY), session.id, Date.now());
      if (start) {
        setShared(START_KEY, rest);
        cx.spawn(async () => this.hostSelf(session));
      }
      if (start && !start.resume && session.id !== this.takeover?.own?.id) this.focusBox(cx);
      if (typeof start?.prompt === "string" && start.prompt.trim()) {
        this.setDraft(start.prompt);
        this.sendChat(cx);
      }
      cx.spawn(async () => {
        const ready = await this.pump.hold(() => launchChat({
          ...session,
          start,
          listed,
          installer: installerOf(),
          show: (patch) => this.chatMarked(patch),
          io: this.launchIo(),
        }));
        if (this.closed) return;
        if (ready) return this.attachChat(ready);
        if (this.returnHeld()) this.chatMarked({});
      });
    });
  }

  focusBox(cx) {
    this.box.focus();
    cx.timer.after(FOCUS_AGAIN_MS, () => this.box.focus());
  }

  openTakeover(token, cx) {
    this.takeover = { token, entry: null, exiting: false, starting: false, turn: null, called: false, unzoomed: false, install: null, refused: null, failure: null, reason: null, cwd: null, parking: false, made: false, own: null, backing: false };
    const over = this.takeover;
    if (checking()) return;
    const pump = this.pumpOn(cx);
    pump.later((cx) => {
      const restored = tookOver(shared(HOSTED_KEY), panes(), token);
      if (restored) {
        this.takeover = null;
        return this.openChat({ id: restored.id, machine: restored.machine }, cx);
      }
      cx.spawn(async () => pump.hold(() => this.takeOver(token, over)));
    });
  }

  async takeOver(token, over) {
    const until = Date.now() + SWITCH_MS;
    let taken = takeTakeover(shared(TAKEOVER_KEY), token, Date.now());
    while (!taken.entry && !this.closed && Date.now() < until) {
      await this.pump.sleep(SWITCH_STEP_MS);
      taken = takeTakeover(shared(TAKEOVER_KEY), token, Date.now());
    }
    if (this.closed) return;
    if (!taken.entry) return this.takeoverChanged({ failure: "lost" });
    setShared(TAKEOVER_KEY, taken.rest);
    const { entry } = taken;
    this.takeoverChanged({ entry });
    this.keepTaking(entry.terminal, () => this.takeover?.entry === entry && !this.takeover.back && (this.takeover.sessions || this.takeover.turn || !this.backDue()))
      .then(() => {
        if (!this.closed && this.takeover === over && !over.back && this.backDue()) this.keepDeclined(over);
      });
    const io = { ...this.launchIo(), terminals: () => terminals(), uuid: () => randomUUID() };
    const still = () => !this.closed && this.takeover === over && !over.called && !over.back;
    const outcome = await switchToChat({ entry, installer: installerOf(), io, show: (patch) => this.turnChanged(patch), still })
      .catch((error) => ({ failure: "error", reason: String(error?.message ?? error) }));
    if (this.closed) return;
    if (entry.auto && outcome.refused) return this.dropAuto();
    if (entry.auto && !this.placeChat()) return;
    if (outcome.sessions) return this.takeoverChanged({ exiting: false, starting: false, turn: null, ...outcome });
    if (!outcome.id) return this.takeoverChanged({ exiting: false, starting: false, turn: null, ...outcome });
    this.pump.later((cx) => this.takeoverStart(outcome, cx));
  }

  async keepDeclined(over) {
    if (over.declined) return;
    const { terminal } = over.entry;
    const until = Date.now() + TAKING_LINGER_MS;
    Object.assign(over, { declined: true, lingering: true });
    while (!this.closed && this.takeover === over && !over.back) {
      decline(terminal);
      if (over.lingering && Date.now() >= until) {
        over.lingering = false;
        if (!over.backing) untake(terminal);
      }
      await this.pump.sleep(SWITCH_STEP_MS);
    }
    undecline(terminal);
  }

  async keepTaking(terminal, going) {
    while (!this.closed && going()) {
      retake(terminal);
      await this.pump.sleep(SWITCH_STEP_MS);
    }
  }

  takeoverStart({ id, start, made }, cx, listed = true) {
    const { entry, token } = this.takeover;
    this.dropEmpty();
    setShared(START_KEY, offerStart(shared(START_KEY), id, start, Date.now()));
    setShared(HOSTED_KEY, withHosted(shared(HOSTED_KEY), panes(), entry.chat, id, entry.machine, token));
    this.takeoverChanged({ sessions: null, busy: false, parking: true, made }, cx);
    this.openChat({ id, machine: entry.machine }, cx, listed);
  }

  async takeoverPick(picked, cx) {
    const over = this.takeover;
    if (!over?.sessions || over.busy || over.back || picked?.alive) return;
    this.takeoverChanged({ busy: true }, cx);
    const claude = await Promise.resolve().then(() => claudeState(terminals(), over.entry.terminal, (args) => hc(args))).catch(() => "unknown");
    if (this.closed || this.takeover !== over || over.back) return;
    if (claude !== "gone") return this.takeoverChanged({ busy: false, sessions: null, refused: claude });
    this.pump.later((cx) => {
      if (this.takeover === over && !over.back) this.takeoverStart({ ...startOf(picked, over.cwd, randomUUID), made: over.made }, cx, false);
    });
  }

  takeoverEnded() {
    const over = this.takeover;
    return Boolean(over && (over.failure || over.refused || over.sessions || over.back));
  }

  turnChanged(patch) {
    const over = this.takeover;
    const chat = over?.entry?.chat;
    const zoomed = () => Boolean(panes().find((p) => p.pane === chat)?.zoomed);
    if (over?.back || over?.called) return this.takeoverChanged(patch);
    try {
      if (patch.turn === "blocked" && zoomed()) {
        run("pane.zoom", { pane: chat });
        over.unzoomed = true;
      }
      if (patch.turn === null && over?.unzoomed) {
        over.unzoomed = false;
        if (!zoomed()) run("pane.zoom", { pane: chat });
      }
    } catch {}
    this.takeoverChanged(patch);
  }

  repaint(cx) {
    if (!cx) return this.pump.mark();
    try {
      cx.notify();
    } catch {}
  }

  takeoverChanged(patch, cx) {
    Object.assign(this.takeover, patch);
    this.repaint(cx);
  }

  backDue() {
    const over = this.takeover;
    if (!over?.entry || over.back) return false;
    if (over.refused || over.failure || over.sessions || over.turn) return true;
    const chat = this.chat;
    return Boolean(chat && !chat.attached && (chat.failure || chat.end || chat.install?.state === "failed"));
  }

  backOffered() {
    return this.backDue() && !this.stranded();
  }

  takeoverStranded() {
    const over = this.takeover;
    return over?.entry && !over.back && (over.refused || over.failure) ? this.stranded() : null;
  }

  terminalShown() {
    try {
      return panes().some((p) => p?.terminal === this.takeover.entry.terminal);
    } catch {
      return true;
    }
  }

  stranded() {
    const { entry, own, session, refused } = this.takeover;
    if (this.terminalShown()) return null;
    const id = own?.id ?? session;
    const hosted = Boolean(id) && (() => {
      try {
        return hostedElsewhere(shared(HOSTED_KEY), panes(), id, entry.chat);
      } catch {
        return false;
      }
    })();
    if (own && refused !== "alive" && !hosted) return null;
    return hosted ? "hosted" : "closed";
  }

  backToTerminal(cx) {
    const over = this.takeover;
    if (over?.backing) return;
    if (over?.turn) {
      over.called = true;
      return this.swapBack();
    }
    if (!over?.own || over.refused === "alive") return this.swapBack();
    over.backing = true;
    retake(over.entry.terminal);
    cx.notify();
    this.keepTaking(over.entry.terminal, () => over.backing);
    cx.spawn(async () => this.pump.hold(async () => {
      const still = () => !this.closed && this.takeover === over && !over.back;
      const gone = (await Promise.resolve().then(() => claudeState(terminals(), over.entry.terminal, (args) => hc(args))).catch(() => "unknown")) === "gone";
      const io = { ...this.launchIo(), panes: () => panes(), terminals: () => terminals(), run: (name, args) => run(name, args) };
      const hostOf = async () => (await installerOf().ensure(over.entry.machine))?.host ?? null;
      const hosted = gone && still() && (await Promise.resolve().then(() => hostedElsewhere(shared(HOSTED_KEY), panes(), over.own.id, over.entry.chat)).catch(() => true));
      const held = !hosted && gone && still() ? await sessionHeld({ own: over.own, machine: over.entry.machine, hostOf, io }).catch(() => "unread") : null;
      const outcome = hosted ? { failure: "hosted" } : held ? { failure: held, id: over.own.id } : gone && still() ? await claudeBack({ entry: over.entry, own: over.own, io, still, hostOf }).catch((error) => ({ failure: "error", reason: String(error?.message ?? error) })) : null;
      over.backing = false;
      if (!still()) {
        if (outcome?.address && !outcome.ended) notify({ title: "Agent chat", body: backText(outcome), level: "error" });
        if (this.takeover?.entry?.terminal !== over.entry.terminal || this.closed) untake(over.entry.terminal);
        return;
      }
      untake(over.entry.terminal);
      if (!outcome || outcome.failure) {
        if (outcome) notify({ title: "Agent chat", body: backText(outcome), level: "error" });
        return this.terminalShown() ? this.swapBack() : this.repaint();
      }
      Object.assign(over, { back: true, sessions: null });
      try {
        run("pane.close", { pane: over.entry.chat });
      } catch (error) {
        notify({ title: "Agent chat", body: `Herdr could not close the chat pane: ${String(error?.message ?? error)}. Claude Code runs in the new terminal beside it.`, level: "error" });
      }
      this.putAway(over.entry, over.made);
    }));
  }

  swapBack() {
    const { chat, pane, terminal } = this.takeover.entry;
    if (this.takeover.unzoomed || panes().find((p) => p.pane === chat)?.zoomed) {
      try {
        run("pane.zoom", { pane });
      } catch {}
    }
    try {
      run("pane.swap", { pane: chat, target: pane });
    } catch (error) {
      notify({ title: "Agent chat", body: `Herdr could not put the terminal back in its place: ${String(error?.message ?? error)}. The chat pane stays.`, level: "error" });
      return;
    }
    Object.assign(this.takeover, { back: true, sessions: null });
    untake(terminal);
    try {
      run("pane.close", { pane: chat });
    } catch (error) {
      notify({ title: "Agent chat", body: `Herdr could not close the chat pane: ${String(error?.message ?? error)}. The terminal is back in its place.`, level: "error" });
    }
  }

  placeChat() {
    const { chat, pane, fill } = this.takeover.entry;
    const zoomed = () => Boolean(panes().find((p) => p.pane === chat)?.zoomed);
    try {
      if (fill && !zoomed()) run("pane.zoom", { pane: chat });
    } catch {}
    try {
      run("pane.swap", { pane: chat, target: pane });
      return true;
    } catch (error) {
      notify({ title: "Agent chat", body: `Herdr could not put the chat in the terminal's place: ${String(error?.message ?? error)}. The terminal stays.`, level: "error" });
      try {
        if (zoomed()) run("pane.zoom", { pane });
      } catch {}
      this.dropAuto();
      return false;
    }
  }

  dropAuto() {
    const { chat, terminal } = this.takeover.entry;
    Object.assign(this.takeover, { back: true, sessions: null });
    untake(terminal);
    try {
      run("pane.close", { pane: chat });
    } catch (error) {
      notify({ title: "Agent chat", body: `Herdr could not close the chat pane: ${String(error?.message ?? error)}. The terminal stays in its place.`, level: "error" });
    }
  }

  parked() {
    if (!this.takeover?.parking) return;
    const { entry, made } = this.takeover;
    this.takeover = null;
    untake(entry.terminal);
    this.putAway(entry, made);
  }

  putAway(entry, made) {
    try {
      if (!panes().some((p) => p?.terminal === entry.terminal)) return;
    } catch {}
    if (!made) return parkTerminal(entry.terminal);
    const io = { run: (name, args) => run(name, args), hc: (args) => hc(args) };
    Promise.resolve().then(() => claudeState(terminals(), entry.terminal, io.hc)).catch(() => "unknown")
      .then((state) => state === "gone" && closeTerminal(entry, io).then((ended) => ended || parkTerminal(entry.terminal)));
  }

  openNew(overlay, request, cx) {
    const pump = this.pumpOn(cx);
    cx.spawn(async () => pump.hold(async () => {
      await pump.sleep(0);
      const outcome = await openWith(request, (ms) => pump.sleep(ms));
      const kept = Boolean(outcome.failure) && !outcome.session && typeof request?.prompt === "string" && !readDraft(NEW_DRAFT_KEY);
      if (kept) saveDraft(NEW_DRAFT_KEY, request.prompt);
      if (outcome.failure) notify({ title: "Agent chat", body: kept ? `${outcome.failure} Your message is back in New chat.` : outcome.failure, level: "error" });
      closeOverlay(overlay);
    }));
  }

  openDraft(cx) {
    const prompt = InputState.new({ placeholder: "Message for the new chat", value: readDraft(NEW_DRAFT_KEY) });
    const filter = InputState.new({ placeholder: "Filter" });
    this.drafting = { prompt, filter, picking: null, project: null, account: null, accounts: null, selected: null, note: null, installed: null, refresh: null, sent: false };
    this.h = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    prompt.on("change", (_e, cx) => {
      if (this.drafting.sent) return;
      saveDraft(NEW_DRAFT_KEY, prompt.value());
      this.drafted({ note: null }, cx);
    });
    prompt.on("submit", (_e, cx) => this.sendDraft(cx));
    filter.on("change", (_e, cx) => this.drafted({ selected: null }, cx));
    filter.on("submit", (_e, cx) => this.pickRow(null, cx));
    this.focusDraft();
    if (checking()) return;
    const pump = this.pumpOn(cx);
    this.listMark(DRAFTS_KEY, true);
    cx.timer.after(FOCUS_AGAIN_MS, () => this.focusDraft());
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") pump.later(() => this.focusDraft());
      }
    });
    cx.spawn(async () => {
      const installed = await exists(`${appHome()}/mods/${PROJECT_FINDER}/mod.json`).catch(() => false);
      if (this.closed) return;
      let refresh = null;
      if (installed) {
        try {
          openOverlay(REFRESH_OVERLAY);
        } catch (error) {
          refresh = String(error?.message ?? error);
        }
      }
      this.drafted({ installed, refresh });
    });
  }

  listMark(key, listed) {
    const own = props()?.pane;
    if (typeof own !== "string" || own === "") return;
    const live = new Set(panes().map((p) => p.pane));
    const kept = Object.fromEntries(Object.entries(shared(key) ?? {}).filter(([pane, on]) => on === true && pane !== own && live.has(pane)));
    try {
      setShared(key, listed ? { ...kept, [own]: true } : kept);
    } catch {}
  }

  dropEmpty() {
    if (shared(EMPTY_KEY)?.[props()?.pane] === true) this.listMark(EMPTY_KEY, false);
  }

  focusDraft() {
    this.h.focus();
    (this.drafting.picking ? this.drafting.filter : this.drafting.prompt).focus();
  }

  drafted(patch, cx) {
    Object.assign(this.drafting, patch);
    this.repaint(cx);
  }

  draftList() {
    const found = projectsOf(shared(PROJECTS_KEY), spaces());
    const { installed } = this.drafting;
    if (found.state === "ready" || installed) return found;
    return { state: installed === null ? "checking" : "missing", projects: [] };
  }

  shownRows() {
    const { picking, filter, accounts } = this.drafting;
    if (picking === "account") return matchingAccounts(accounts?.accounts ?? [], filter.value());
    return matchingProjects(this.draftList().projects, filter.value());
  }

  rowKey(row) {
    return this.drafting.picking === "account" ? row : projectKey(row);
  }

  rowAt(shown) {
    const at = shown.findIndex((row) => this.rowKey(row) === this.drafting.selected);
    return at === -1 ? 0 : at;
  }

  draftNote(list) {
    const { refresh, note, accounts, project } = this.drafting;
    if (note) return note;
    if (refresh && list.state !== "ready") return `Herdr could not ask Project Finder for its project list: ${refresh}`;
    if (project && accounts?.failed) return `Herdr could not list the Claude accounts on ${project.machine ?? "this computer"}, so the chat starts under the account the project uses.`;
    return listNote(list.state);
  }

  accountReady() {
    return Boolean(this.drafting.project && this.drafting.accounts?.accounts?.length);
  }

  startPick(picking, cx) {
    const { filter, project, account, accounts } = this.drafting;
    filter.set_value("");
    const selected = picking === "account" ? account ?? accounts?.account ?? null : project ? projectKey(project) : null;
    this.drafted({ picking, selected }, cx);
    this.scroll.scroll_to_item(this.rowAt(this.shownRows()));
    filter.focus();
  }

  stopPick(cx) {
    this.drafted({ picking: null }, cx);
    this.drafting.prompt.focus();
  }

  nextPick(cx) {
    const { picking } = this.drafting;
    if (picking === null) return this.startPick("project", cx);
    if (picking === "project" && this.accountReady()) return this.startPick("account", cx);
    this.stopPick(cx);
  }

  pickRow(row, cx) {
    const shown = this.shownRows();
    const picked = row ?? shown[this.rowAt(shown)];
    if (!picked) return;
    if (this.drafting.picking === "account") this.drafted({ account: picked, picking: null, note: null }, cx);
    else this.pickProject(picked, cx);
    this.drafting.prompt.focus();
  }

  pickProject(project, cx) {
    const same = this.drafting.project && projectKey(this.drafting.project) === projectKey(project);
    this.drafted({ project, picking: null, note: null, ...(same ? {} : { account: null, accounts: null }) }, cx);
    if (same || checking()) return;
    cx.spawn(async () => {
      const found = await projectAccounts(project, { exec: (command, args, options) => exec(command, args, options) });
      const current = this.drafting.project;
      if (this.closed || !current || projectKey(current) !== projectKey(project)) return;
      this.drafted({ accounts: found ?? { failed: true } });
    });
  }

  moveRow(by, cx) {
    const shown = this.shownRows();
    if (!shown.length) return;
    const at = Math.max(0, Math.min(shown.length - 1, this.rowAt(shown) + by));
    this.drafted({ selected: this.rowKey(shown[at]) }, cx);
    this.scroll.scroll_to_item(at);
  }

  closeDraft() {
    const failed = (body) => notify({ title: "Agent chat", body, level: "error" });
    const { tab, space } = ownPlace(panes(), spaces(), props()?.pane);
    if (!tab || !space) return failed("Herdr does not list this New chat tab, so it stays open.");
    const tabs = spaces().find((item) => item.id === space)?.tabs ?? [];
    const last = !tabs.some((entry) => typeof entry?.id === "string" && entry.id !== "" && entry.id !== tab);
    try {
      if (last && props()?.madeSpace !== true) run("tab.new", { space, focus: false });
      run("tab.close", { id: tab, confirmed: true });
    } catch (error) {
      failed(`Herdr could not close the New chat tab: ${String(error?.message ?? error)}`);
    }
  }

  sendDraft(cx) {
    const state = this.drafting;
    if (state.sent) return;
    const here = ownPlace(panes(), spaces(), props()?.pane);
    const account = state.account ?? state.accounts?.account ?? null;
    const asked = newChatRequest(state.prompt.value(), state.project, account, spaces(), here);
    if (asked.refused === "message") return this.drafted({ note: "Type a message for the new chat first." }, cx);
    if (asked.refused === "project") {
      this.startPick("project", cx);
      return this.drafted({ note: this.draftList().state === "ready" ? "Pick a project for the chat first." : null }, cx);
    }
    if (asked.inPlace) return this.sendInPlace(asked.open, cx);
    try {
      openOverlay({ ...OPEN_OVERLAY, props: { open: asked.open } });
    } catch (error) {
      return this.drafted({ note: `Herdr could not open the chat: ${String(error?.message ?? error)}` }, cx);
    }
    state.sent = true;
    saveDraft(NEW_DRAFT_KEY, "");
    this.closeDraft();
  }

  sendInPlace(request, cx) {
    const state = this.drafting;
    this.drafted({ sent: true, note: null }, cx);
    const pump = this.pump;
    return cx.spawn(async () => pump.hold(async () => {
      const outcome = await openWith(request, (ms) => pump.sleep(ms));
      if (outcome.session) saveDraft(NEW_DRAFT_KEY, "");
      if (this.closed) return;
      pump.later(() => {
        if (outcome.session) state.prompt.set_value("");
        else saveDraft(NEW_DRAFT_KEY, state.prompt.value());
        this.drafted({ sent: false, note: outcome.failure ?? null });
        this.focusDraft();
      });
    }));
  }

  draftKey(e, cx) {
    const k = e.key;
    const { picking } = this.drafting;
    if (k === "escape") picking ? this.stopPick(cx) : this.closeDraft();
    else if (k === "tab") this.nextPick(cx);
    else if (picking && (k === "up" || k === "down")) this.moveRow(k === "up" ? -1 : 1, cx);
    else return;
    cx.stop_propagation();
  }

  draftView() {
    const t = palette(theme());
    const state = this.drafting;
    const list = this.draftList();
    const shown = state.picking ? this.shownRows() : [];
    const at = this.rowAt(shown);
    const note = this.draftNote(list);
    const where = (project) => project.machine ?? "this computer";
    const account = state.account ?? state.accounts?.account ?? null;
    const chipBox = (id, label, picking) => (state.picking === picking
      ? Input.new(state.filter).h(28).flex_1().px(8).items_center().rounded(6).border_1().border_color(t.accent).bg(t.background).text_color(t.foreground)
      : h_flex().id(id).h(28).flex_1().min_w(0).px(8).gap(6).items_center().rounded(6).border_1().border_color(t.border).cursor_pointer()
        .accessibility_label(label)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.startPick(picking, cx);
        }));
    const projectChip = chipBox("new-chat-chip", state.project ? `Project ${projectName(state.project)} on ${where(state.project)}` : "Pick a project", "project")
      .when(state.picking !== "project" && Boolean(state.project), (el) => el
        .child(div().flex_none().text_color(t.foreground).child(projectName(state.project ?? { path: "" })))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${state.project?.path ?? ""} · ${where(state.project ?? {})}`)))
      .when(state.picking !== "project" && !state.project, (el) => el.child(div().text_color(t.dim).child("Pick a project (Tab)")));
    const accountChip = !state.project
      ? null
      : !this.accountReady()
        ? h_flex().id("new-chat-account-wait").h(28).flex_1().min_w(0).px(8).items_center().rounded(6).border_1().border_color(t.border)
          .child(div().truncate().text_color(t.dim).child(state.accounts?.failed ? "The project's own Claude account" : "Finding Claude accounts…"))
        : chipBox("new-chat-account", `Claude account ${accountName(account)}`, "account")
          .when(state.picking !== "account", (el) => el
            .child(div().flex_none().text_color(t.foreground).child(accountName(account)))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(account)));
    const row = (item, n) => {
      const project = state.picking === "project";
      return h_flex().id(`new-chat-${project ? "project" : "account"}-${n}`).flex_none().h(PROJECT_ROW).px(8).gap(8).items_center().rounded(6).cursor_pointer()
        .accessibility_label(project ? `${projectName(item)} on ${where(item)}` : `Claude account ${accountName(item)}`)
        .when(n === at, (el) => el.bg(t.selected))
        .when(n !== at, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.pickRow(item, cx);
        })
        .child(div().flex_none().text_color(t.foreground).child(project ? projectName(item) : accountName(item)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(project ? item.path : item))
        .when(project && Boolean(item.space), (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child("open")))
        .when(project, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(where(item))))
        .when(!project && item === state.accounts?.account, (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child("project default")));
    };
    const empty = state.picking && shown.length === 0 && (state.picking === "account" || list.state === "ready") ? "Nothing matches the filter." : null;
    const hint = state.picking ? "↑/↓ move · Enter picks · Tab next · Esc back to the message" : "Tab picks a project, then an account · Enter opens the chat · Esc closes and keeps the message";
    return v_flex().id("new-chat").size_full().min_h(0).p(24).items_center().justify_center().bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.h)
      .on_key_down((e, cx) => this.draftKey(e, cx))
      .child(v_flex().id("new-chat-box").w_full().max_w(DRAFT_WIDTH).min_h(0).gap(8)
        .child(div().id("new-chat-title").flex_none().font_semibold().text_size(16).child("New chat"))
        .child(Input.new(state.prompt).h(40).flex_none().px(12).items_center().rounded(8).border_1().border_color(state.picking ? t.border : t.accent).bg(t.background).text_color(t.foreground))
        .child(h_flex().id("new-chat-chip-row").flex_none().h(28).gap(8).items_center().child(projectChip).when(Boolean(accountChip), (el) => el.child(accountChip)))
        .child(div().id("new-chat-note").flex_none().min_h(32).text_size(12).text_color(state.note || list.state === "missing" ? t.blocked : t.dim).whitespace_normal().child(note ?? empty ?? ""))
        .child(v_flex().id("new-chat-rows").flex_none().h(DRAFT_ROWS * (PROJECT_ROW + 2)).overflow_y_scroll().track_scroll(this.scroll).gap(2)
          .children(shown.map(row)))
        .child(div().id("new-chat-hint").flex_none().text_size(11).text_color(t.dim).child(hint)));
  }

  openContinue(overlay, request, cx) {
    this.overlay = overlay;
    this.continuing = { target: null, install: null, refused: null, failure: null, sessions: null, cwd: null, busy: false };
    const pump = this.pumpOn(cx);
    cx.spawn(async () => pump.hold(async () => {
      await pump.sleep(0);
      const target = continueTarget(request, spaces());
      if (!target) return this.continued({ refused: "target" });
      this.continued({ target });
      const io = this.launchIo();
      const found = await findSession({ target, installer: installerOf(), io, show: (patch) => this.continued(patch), claude: () => claudeState(terminals(), target.terminal, io.hc) })
        .catch((error) => ({ failure: "error", reason: String(error?.message ?? error) }));
      if (this.closed) return;
      this.continued(found);
      if (found.sessions && !found.sessions.length) return this.continueWith(null);
    }));
  }

  continued(patch, cx) {
    Object.assign(this.continuing, patch);
    this.repaint(cx);
  }

  continueWith(entry, cx) {
    const { target, cwd, busy } = this.continuing;
    if (busy || !target || !cwd) return;
    if (entry?.alive) return this.continued({ refused: "alive" }, cx);
    this.continued({ busy: true, refused: null }, cx);
    return this.pump.hold(async () => {
      const claude = await Promise.resolve().then(() => claudeState(terminals(), target.terminal, (args) => hc(args))).catch(() => "unknown");
      if (this.closed) return;
      if (claude !== "gone") return this.continued({ busy: false, refused: claude });
      const { id, start } = startOf(entry, cwd, randomUUID);
      const { pane: opened, why } = await startBeside({ pane: target.pane, session: id, machine: target.machine, start }, (ms) => this.pump.sleep(ms));
      if (!opened) splitFailed(why);
      closeOverlay(this.overlay);
    });
  }

  continueView() {
    const t = palette(theme());
    const state = this.continuing;
    const blocked = Boolean(state.refused || state.failure);
    const now = Date.now();
    return v_flex().id("continue").size_full().min_h(0).p(12).gap(8).bg(t.background).text_color(t.foreground).text_size(13)
      .child(div().id("continue-title").flex_none().font_semibold().child("Continue in chat"))
      .child(div().id("continue-note").flex_none().text_size(12).text_color(blocked ? t.blocked : t.dim).whitespace_normal()
        .child(state.busy ? "Opening the chat…" : continueText(state, state.target?.machine ?? null)))
      .child(this.sessionList(t, state, (entry, cx) => this.continueWith(entry, cx), now))
      .child(h_flex().flex_none().child(div().flex_1())
        .child(div().id("continue-close").flex_none().px(10).py(4).rounded(6).border_1().border_color(t.border).text_size(12).cursor_pointer()
          .accessibility_label("Close")
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            closeOverlay(this.overlay);
          })
          .child("Close")));
  }

  sessionList(t, state, pick, now) {
    const shown = state.sessions ?? [];
    const row = (id, line, detail, open, entry) => v_flex().id(id).flex_none().px(8).py(6).rounded(6).gap(2)
      .accessibility_label(line)
      .disabled(!open)
      .when(open, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        cx.spawn(async (cx) => pick(entry, cx));
      })
      .child(div().truncate().text_color(open ? t.foreground : t.dim).child(line))
      .child(div().text_size(11).text_color(t.dim).child(detail));
    return v_flex().id("continue-list").flex_1().min_h(0).overflow_y_scroll().gap(2)
      .when(shown.length > 0, (el) => el.child(row("continue-new", "New chat", `A fresh session in ${state.cwd}`, !state.busy, null)))
      .children(shown.map((entry, n) => row(`continue-row-${n}`, promptLine(entry.title), [agoText(entry.at, now), entry.alive ? "Runs in a chat" : null].filter(Boolean).join(" · "), !entry.alive && !state.busy, entry)));
  }

  launchIo() {
    return {
      hc: (args) => hc(args),
      exec: (command, args, options) => exec(command, args, options),
      read: (path) => readTextFile(path),
      watch: (dir) => watchFolder(dir),
      home: () => home(),
      sleep: (ms) => this.pump.sleep(ms),
      now: () => Date.now(),
    };
  }

  switchHeldOrWhy() {
    return this.switchHeld().catch((error) => ({ failure: "error", reason: String(error?.message ?? error) }));
  }

  async switchHeld() {
    const { id, session } = this.chat;
    if (this.switching || switchingNow(shared(SWITCHING_KEY), id, Date.now())) return { failure: "busy" };
    const address = await switchTerminal(terminals(), session ?? id, (args) => hc(args));
    return address ? { failure: "terminal", address } : null;
  }

  resume(cx) {
    if (!resumable(this.chat.end) || this.chat.resume?.busy) return;
    const { id, machine } = this.chat;
    const show = (patch) => this.chatMarked({ resume: { ...this.chat.resume, ...patch } });
    show({ busy: true, install: null, failure: null });
    cx.spawn(async () => {
      try {
        const held = await this.switchHeldOrWhy();
        if (held) return show({ busy: false, failure: heldFailure(held, "resume") });
        const outcome = await this.pump.hold(() => resumeChat({ id, machine, installer: installerOf(), io: this.launchIo(), show, keep: (unsent) => this.keepUnsent(unsent) }))
          .catch((error) => ({ failure: { error: "hc", reason: String(error?.message ?? error) } }));
        if (this.closed) return;
        if (outcome.failure) return show({ busy: false, failure: outcome.failure });
        this.source?.close();
        this.chatMarked({ end: null, stopped: null, resume: null, attached: false, link: true, put: false });
        this.attachChat(outcome.ready);
      } finally {
        this.upgrading = false;
      }
    });
  }

  upgradeHost(cx) {
    this.upgrading = true;
    const { id, machine } = this.chat;
    const command = controlCommand("stop", undefined, { id: randomUUID(), from: this.from, at: Date.now() });
    cx.spawn(async () => {
      const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed && !this.chat.end }).catch(() => "send-failed");
      if (!failed || this.closed || this.chat.end) return;
      this.upgrading = false;
      this.chatMarked({});
    });
  }

  newChat(cx) {
    const { end, machine, folder, id } = this.chat;
    if (end?.reason !== "session-not-found" || this.chat.fresh || this.newChecking) return;
    this.newChecking = true;
    this.chatChanged({ resume: null }, cx);
    cx.spawn(async () => {
      const held = await this.switchHeldOrWhy();
      this.newChecking = false;
      if (this.closed) return;
      if (held) return this.chatChanged({ resume: { busy: false, failure: heldFailure(held, "new") } });
      this.pump.later((cx) => this.startNewChat({ end, machine, folder, id }, cx));
    });
  }

  startNewChat({ end, machine, folder, id }, cx) {
    const pane = chatPane(panes(), props()?.pane) ?? hostedPane(shared(HOSTED_KEY), panes(), id);
    if (!pane || !absolute(folder)) {
      notify({ title: "Agent chat", body: pane ? "The chat does not know the session's folder, so no new chat was started." : "Herdr cannot tell which pane this chat is in, so no new chat was started.", level: "error" });
      return;
    }
    const session = randomUUID();
    const items = unsentList(end.unsent);
    saveDraft(draftKey(session), [...items.map((item) => item.text), this.box.value()].filter((text) => text.trim()).join("\n\n"));
    saveFiles(filesKey(session), [...new Set([...items.flatMap((item) => item.paths), ...this.files])], storage());
    this.chatChanged({ fresh: true }, cx);
    cx.spawn(async () => this.pump.hold(async () => {
      const { pane: opened, why } = await startBeside({ pane, session, machine, start: { folder } }, (ms) => this.pump.sleep(ms));
      if (!opened) {
        splitFailed(why);
        if (!why) return;
        saveDraft(draftKey(session), "");
        saveFiles(filesKey(session), [], storage());
        return this.chatChanged({ fresh: false });
      }
      try {
        run("pane.swap", { pane: opened, target: pane });
      } catch (error) {
        notify({ title: "Agent chat", body: `Herdr could not put the new chat in this chat's place: ${String(error?.message ?? error)}. Both chats stay open.`, level: "error" });
        return;
      }
      try {
        run("pane.close", { pane });
      } catch (error) {
        notify({ title: "Agent chat", body: `Herdr could not close the ended chat: ${String(error?.message ?? error)}. The new chat is open beside it.`, level: "error" });
      }
    }));
  }

  leftOver(unsent) {
    const own = unsentList(unsent);
    const known = new Set(own.map((item) => item.qid).filter(Boolean));
    return [...own, ...(this.outbox?.stranded() ?? []).filter((item) => !known.has(item.qid))];
  }

  keepUnsent(unsent) {
    if (this.chat.put) return;
    this.chat.put = true;
    const items = this.leftOver(unsent);
    if (!items.length) return;
    this.setDraft([...items.map((item) => item.text), this.box.value()].filter((text) => text.trim()).join("\n\n"));
    this.setFiles([...new Set([...items.flatMap((item) => item.paths), ...this.files])]);
  }

  chatChanged(patch, cx) {
    Object.assign(this.chat, patch);
    if (this.feed) this.feed.version += 1;
    this.repaint(cx);
  }

  chatMarked(patch) {
    Object.assign(this.chat, patch);
    if (this.feed) this.feed.version += 1;
    this.pump.mark();
  }

  attachChat(ready) {
    const pump = this.pump;
    const { id, machine } = this.chat;
    const held = this.held?.items ?? [];
    const outbox = this.held?.outbox ?? createOutbox();
    this.held = null;
    const tasks = createTasks();
    const feed = { ready: false, version: (this.feed?.version ?? 0) + 1, files: { main: null }, turns: () => [...sink.stream().turns(), ...outbox.turns()], lead: () => ({ ...sink.stream().lead(), ...tasks.lead() }), agents: () => tasks.agents(), stats: () => tasks.stats(), result: () => sink.stream().session().result };
    const changed = (patch = {}) => this.chatMarked(patch);
    const learn = (take) => {
      take(this.known);
      this.commands = this.known.list() ?? (machine ? null : this.disk);
    };
    const starting = createStarting();
    this.starting = starting;
    const requests = createRequests();
    this.requests = requests;
    this.unmeasured = null;
    this.unsized = null;
    const controls = createControls();
    this.controls = controls;
    const closeCards = () => {
      requests.end();
      this.answeredHere = [];
      tasks.end();
      controls.end();
      this.picker = null;
      this.confirming = null;
      this.compose = { ...this.compose, stopping: false };
      this.requestCards();
    };
    let upgradeTried = false;
    const base = streamSink(createStream, {
      state: (state) => {
        tasks.state(state);
        const counted = tasks.counted(state);
        if (requests.state(state)) this.requestCards();
        const queued = outbox.state(state);
        const patch = { hostState: state.session_state, mainTurn: typeof state.main_turn === "boolean" ? state.main_turn : null, model: textOf(state.model), mode: textOf(state.permission_mode), effort: effortOf(state.effort), folder: textOf(state.cwd) ?? this.chat.folder, session: UUID.test(state.session_id ?? "") ? state.session_id : this.chat.session, pid: hostPid(state.pid) ? state.pid : null, branch: plain(state.branch) || null, configDir: absolute(state.config_dir) ? state.config_dir : null, hostName: textOf(state.machine) ?? null, upstream: state.upstream ?? null, pr: state.pr ?? null, startedAt: Number.isFinite(state.started_at) ? state.started_at : null, ...(machine ? {} : { cwd: state.cwd }) };
        const moved = ["hostState", "mainTurn", "model", "mode", "effort", "cwd", "folder", "session", "pid", "branch", "configDir", "hostName", "startedAt"].some((key) => patch[key] !== this.chat[key]) || ["upstream", "pr"].some((key) => JSON.stringify(patch[key]) !== JSON.stringify(this.chat[key] ?? null));
        if (!upgradeTried && upgradeDue(state, ready.version) && !outbox.busy() && !controls.busy()) {
          upgradeTried = true;
          this.upgrading = true;
          pump.later((cx) => this.upgradeHost(cx));
        }
        if (feed.ready) return (queued || moved || counted) && changed(patch);
        feed.ready = true;
        changed({ ...patch, attached: true });
        this.parked();
        if (!machine) pump.later((cx) => cx.spawn(async () => this.loadCommands()));
      },
      ended: (end) => {
        outbox.end("ended");
        closeCards();
        const upgrading = this.upgrading && end.reason === "stopped";
        this.upgrading = upgrading;
        changed({ end: { kind: "ended", ...end, ...(upgrading ? { upgrade: true } : {}) }, stopped: Date.now() });
        if (upgrading) pump.later((cx) => this.resume(cx));
      },
      missing: () => {
        outbox.end("no-host");
        closeCards();
        this.upgrading = false;
        changed({ end: { kind: "missing" }, stopped: Date.now() });
      },
      mismatch: (protocol) => {
        closeCards();
        this.upgrading = false;
        changed({ end: { kind: "mismatch", protocol } });
      },
      error: (error) => {
        if (error?.reason !== "refused") return;
        closeCards();
        this.upgrading = false;
        changed({ end: { kind: "refused", reason: error.message || null } });
      },
      request: (line) => this.requestLine(requests.line(line)),
      skipped: () => {
        this.compose = { ...this.compose, note: SKIPPED_NOTE };
        changed();
      },
      synced: (state) => this.requestLine(requests.sync(state)),
      link: (up) => changed({ link: up }),
      reset: () => {
        outbox.reset();
        requests.reset();
        tasks.reset();
        controls.reset();
        this.picker = null;
        this.confirming = null;
        this.models = [];
        this.initMode = null;
        this.compose = { ...this.compose, stopping: false };
        this.requestCards();
        learn((known) => known.reset());
        starting.reset();
        changed();
      },
    });
    const sink = {
      ...base,
      line: (line) => {
        base.line(line);
        this.cancelLine(outbox.line(line));
        tasks.line(line);
        this.requestLine(requests.line(line));
        this.controlLine(controls.line(line));
        starting.line(line);
        if (line.kind === "sdk" && isCommandsChanged(line.msg)) learn((known) => known.changed(line.msg));
        changed();
      },
      init: (file) => {
        learn((known) => known.init(file));
        this.models = modelsOf(file);
        this.initMode = textOf(file?.current_permission_mode) ?? null;
        starting.init();
        changed();
      },
      live: (file, read) => {
        base.live(file, read);
        changed();
      },
    };
    this.feed = feed;
    this.outbox = outbox;
    this.hosted = { root: ready.root, host: ready.host };
    this.trace = machine || !UUID.test(id) ? quiet : createTrace({
      path: `${appHome()}/agent-chat/trace/${id}.jsonl`,
      now: () => Date.now(),
      io: { mkdir: (path) => mkdir(path, { recursive: true }), read: (path) => readTextFile(path), write: (path, text, expected) => writeTextFile(path, text, expected) },
    });
    this.source = keepReading({
      id,
      machine,
      root: ready.root,
      host: ready.host,
      sink,
      io: {
        read: (path) => readTextFile(path),
        watch: (dir) => watchFolder(dir),
        exec: (command, args, options) => exec(command, args, options),
        connect: (url) => WebSocket.connect(url),
        sleep: (ms) => pump.sleep(ms),
        now: () => Date.now(),
        hosting: () => hostRunning(terminals(), id, machine),
      },
      trace: this.trace,
    });
    const source = this.source;
    pump.later((cx) => cx.spawn(async () => source.start()));
    if (!held.length) return;
    this.compose = { ...this.compose, note: null };
    pump.later((cx) => cx.spawn(async () => {
      for (const { command } of held) {
        const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed }).catch(() => "send-failed");
        if (!failed || this.closed) continue;
        outbox.fail(command.id, failed);
        this.chatMarked({});
      }
    }));
  }

  returnHeld() {
    const items = this.held?.items ?? [];
    this.held = null;
    if (!items.length) return false;
    this.setDraft([...items.map((item) => item.text), this.box.value()].filter((text) => text.trim()).join("\n\n"));
    this.setFiles([...new Set([...items.flatMap((item) => item.paths), ...this.files])]);
    this.compose = { ...this.compose, note: "Not sent: the chat did not reach its host. Your text is back in the box." };
    return true;
  }

  setCards(found) {
    if (found.map(shownAs).join(" ") === this.cards.map(shownAs).join(" ")) return;
    const was = new Map(this.cards.map((card) => [card.id, card]));
    const arrived = found.findLast((card) => !this.answers.has(card.id));
    for (const card of found) if (!this.answers.has(card.id) || Boolean(was.get(card.id)?.unreadable) !== Boolean(card.unreadable)) this.answers.set(card.id, freshCard(card));
    for (const id of [...this.answers.keys()]) if (!found.some((card) => card.id === id)) this.answers.delete(id);
    this.cards = found;
    this.rebuild();
    if (this.typing && !this.answers.has(this.typing.id)) {
      this.typing = null;
      this.pump.later(() => {
        this.input.blur();
        this.h.focus();
      });
    }
    if (arrived) this.active = arrived.id;
    else if (!found.some((card) => card.id === this.active)) this.active = found[0]?.id ?? null;
    if (arrived) this.zone = "card";
    if (!found.length) this.zone = "feed";
    this.pump.mark();
  }

  requestCards() {
    const cards = this.requests.cards();
    this.setCards(cards);
    for (const card of cards) {
      const state = this.answers.get(card.id);
      if (state && !state.sending && this.requests.waiting(card.id)) this.answers.set(card.id, { ...state, sending: true, note: null });
    }
  }

  requestLine(events) {
    for (const event of events) {
      const now = this.answers.get(event.request_id);
      const card = this.cards.find((c) => c.id === event.request_id);
      if (event.refused && now) {
        this.answers.set(event.request_id, { ...now, sending: false, note: `The host refused this answer (${event.refused}). Try again, or ${card?.kind === "permission" ? "deny the request" : "cancel the question"}.` });
        this.cardBack(card);
      } else if (event.closed === "answered" && card?.kind === "question") this.answeredHere = [...this.answeredHere.filter((had) => had.id !== card.id), card];
      else if (CLOSED[event.closed]) {
        this.compose = { ...this.compose, note: CLOSED[event.closed](asked(card)) };
        this.unknownNote = event.closed === "unknown" ? { id: event.request_id, note: this.compose.note } : null;
      } else if (event.reopened && this.unknownNote?.id === event.request_id && this.compose.note === this.unknownNote.note) this.compose = { ...this.compose, note: null };
    }
    this.requestCards();
  }

  inboxIo() {
    return {
      write: (path, text) => writeTextFile(path, text, null),
      exec: (name, args, options) => exec(name, args, options),
      sleep: (ms) => this.pump.sleep(ms),
    };
  }

  async answerRequest(cx, card, cancel) {
    const state = this.answers.get(card.id);
    if (!state || state.sending) return;
    const answers = cancel ? null : answerOf(card, state);
    if (this.chat.end || (!cancel && !answers)) {
      this.answers.set(card.id, { ...state, note: this.chat.end ? `Not sent: ${NOT_SENT.ended}.` : unsentWhy(card, state) });
      cx.notify();
      return;
    }
    const meta = { id: randomUUID(), from: this.from, at: Date.now() };
    await this.sendAnswer(cx, card, cancel ? cancelCommand(card, meta) : answerCommand(card, answers, meta));
  }

  async approve(cx, card, choice) {
    const state = this.answers.get(card.id);
    if (!state || state.sending) return;
    if (this.chat.end) {
      this.answers.set(card.id, { ...state, note: `Not sent: ${NOT_SENT.ended}.` });
      cx.notify();
      return;
    }
    await this.sendAnswer(cx, card, approvalCommand(card, choice, state.texts.deny, { id: randomUUID(), from: this.from, at: Date.now() }));
  }

  async sendAnswer(cx, card, command) {
    this.requests.sent(command);
    this.answers.set(card.id, { ...this.answers.get(card.id), sending: true, note: null });
    if (!this.shownCards().length) this.zone = "feed";
    cx.notify();
    const { id, machine } = this.chat;
    const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed && this.requests.pending(command) }).catch(() => "send-failed");
    if (!failed) return this.awaitAnswer(card, command);
    this.requests.failed(command);
    const now = this.answers.get(card.id);
    if (!now?.sending) return;
    this.answers.set(card.id, { ...now, sending: false, note: `Not sent: ${NOT_SENT[failed] ?? failed}.` });
    this.cardBack(card);
    this.pump.mark();
  }

  async awaitAnswer(card, command) {
    if (card.kind !== "question") return;
    await this.pump.sleep(ANSWER_WAIT_MS);
    await this.confirmed(command);
    const now = this.answers.get(card.id);
    if (this.closed || !this.requests.pending(command) || !now?.sending) return;
    this.requests.stale(command);
    this.answers.set(card.id, { ...now, sending: false, note: "The host has not confirmed this answer, so it may not have arrived. Answer again, or cancel the question." });
    this.cardBack(card);
    this.pump.mark();
  }

  async confirmed(command) {
    const until = Date.now() + CONFIRM_MS;
    while (!this.closed && this.requests.pending(command) && Date.now() < until) {
      const read = await Promise.race([this.source?.confirm() ?? true, this.pump.sleep(until - Date.now()).then(() => null)]);
      if (read !== false) return;
      await this.pump.sleep(BEAT_MS);
    }
  }

  shownCards() {
    return this.cards.filter((card) => card.kind === "permission" || !this.answers.get(card.id)?.sending);
  }

  cardBack(card) {
    if (card?.kind !== "question") return;
    this.active = card.id;
    this.zone = "card";
  }

  activeCard() {
    const shown = this.shownCards();
    return shown.find((card) => card.id === this.active) ?? shown[0] ?? null;
  }

  cardAct(id, action, cx, at) {
    const card = this.cards.find((c) => c.id === id);
    const state = this.answers.get(id);
    if (!card || !state) return this.cardGone();
    if (card.kind === "permission") return this.approvalAct(card, state, action, cx, at);
    const { state: next, effect } = cardStep(card, at === undefined ? state : { ...state, cursor: at }, action);
    this.answers.set(id, next);
    this.active = id;
    this.zone = effect === "feed" ? "feed" : "card";
    if (effect === "type") this.startTyping(card, stops(card, tabOf(card, next))[next.cursor].q);
    this.cardEffect(card, effect, cx);
  }

  cardEffect(card, effect, cx) {
    if (effect === "send") cx.spawn(async (cx) => this.answerRequest(cx, card, false));
    if (effect === "cancel") cx.spawn(async (cx) => this.answerRequest(cx, card, true));
  }

  approvalAct(card, state, action, cx, at) {
    const { state: next, effect } = approvalStep(card, at === undefined ? state : { ...state, cursor: at }, action);
    this.answers.set(card.id, next);
    this.active = card.id;
    this.zone = effect === "feed" ? "feed" : "card";
    if (effect === "type") this.startTyping(card, "deny");
    else if (effect && effect !== "feed") cx.spawn(async (cx) => this.approve(cx, card, effect));
  }

  cardGone() {
    this.compose = { ...this.compose, note: "That question is no longer open." };
  }

  cardClick(id, at, action, cx) {
    if (!this.pressed()) return;
    this.h.focus();
    if (!this.shownCards().some((card) => card.id === id)) return;
    this.cardAct(id, action, cx, at);
    cx.notify();
  }

  tabClick(id, tab, cx) {
    if (!this.pressed()) return;
    this.h.focus();
    const card = this.cards.find((c) => c.id === id);
    const state = this.answers.get(id);
    if (card && state && !state.sending) {
      this.answers.set(id, toTab(card, state, tab));
      this.active = id;
      this.zone = "card";
    }
    cx.notify();
  }

  startTyping(card, q) {
    this.typing = { id: card.id, q };
    this.input.set_value(this.answers.get(card.id).texts[q]);
    this.input.focus();
  }

  noted(card, state, q) {
    return card.kind === "permission" ? withNote(state, this.input.value()) : typed(card, state, q, this.input.value());
  }

  edited(cx) {
    const { id, q } = this.typing ?? {};
    const card = this.cards.find((c) => c.id === id);
    if (!card || !this.answers.has(id)) return;
    this.answers.set(id, this.noted(card, this.answers.get(id), q));
    cx.notify();
  }

  endTyping(cx, advance, refocus) {
    if (!this.typing) return;
    const { id, q } = this.typing;
    this.typing = null;
    const card = this.cards.find((c) => c.id === id);
    if (card?.kind === "permission" && this.answers.has(id)) {
      const next = this.noted(card, this.answers.get(id), q);
      this.answers.set(id, advance ? { ...next, cursor: approvalStops(card).findIndex((stop) => stop.choice === "deny") } : next);
    } else if (card && this.answers.has(id)) {
      const next = typed(card, this.answers.get(id), q, this.input.value());
      const done = advance ? finish(card, next, q) : { state: next, effect: null };
      this.answers.set(id, done.state);
      this.cardEffect(card, done.effect, cx);
    }
    if (refocus) {
      this.input.blur();
      this.h.focus();
    }
    cx.notify();
  }

  refreshKept() {
    return refreshKept(this.files, { ...this.keeping, sleep: (ms) => this.pump.sleep(ms) });
  }

  keepDropped(paths, cx, add) {
    if (!(Array.isArray(paths) && paths.some(fleeting))) return add(paths, cx);
    cx.spawn(async () => {
      const kept = await keepFiles(paths, { ...this.keeping, sleep: (ms) => this.pump.sleep(ms) });
      this.pump.later((cx) => {
        this.compose = { ...this.compose, note: null };
        if (kept.paths.length) add(kept.paths, cx);
        const note = [this.compose.note, lostNote(kept.lost)].filter(Boolean).join(" ");
        this.compose = { ...this.compose, note: note || null };
        cx.notify();
      });
    });
  }

  dropAnywhere(paths, cx, from = "the drop") {
    this.keepDropped(paths, cx, (list, cx) => this.addPaths(list, cx, from));
  }

  track() {
    const now = this.box.value();
    if (now === this.compose.now) return;
    if (this.menu.fill && this.menu.fill.text !== now) this.endFill();
    this.compose = { ...this.compose, now, note: null };
    saveDraft(this.draft, now);
  }

  endFill() {
    const { text } = this.menu.fill;
    const at = matching(this.commands, menuQuery(text)).findIndex((entry) => `/${entry.name}` === text);
    this.menu = { ...this.menu, at: Math.max(0, at), fill: null };
  }

  setDraft(text) {
    this.box.set_value(text);
    this.synced();
  }

  synced() {
    const text = this.box.value();
    this.compose = { ...this.compose, now: text };
    this.menu = { ...this.menu, query: menuQuery(text), at: 0, fill: null };
    saveDraft(this.draft, text);
  }

  showDraft(text) {
    this.box.set_value(text);
    this.box.set_selected_range({ start: text.length, end: text.length });
    this.compose = { ...this.compose, now: text };
    saveDraft(this.draft, text);
  }

  enter(cx, part, shift) {
    const plan = afterEnter(part.prev, part.state.value(), part.state.selected_range(), shift || part.kind === "code");
    if (plan.act === "newline") this.newline(part, cx);
    part.prev = part.now;
    if (plan.act !== "send") return;
    if (plan.text !== part.state.value()) {
      this.box.put(part, plan.text);
      this.synced();
    }
    const text = this.box.value();
    const pick = this.menuPick(text);
    if (pick) return this.pickCommand(pick, cx);
    const next = !withPaths(text, this.files).trim() && this.nextQueued();
    if (next) return this.sendNow(next, cx);
    this.sendChat(cx);
  }

  menuTyped(text = this.box.value()) {
    return this.menu.fill?.text === text ? this.menu.fill.typed : text;
  }

  menuItems(text = this.box.value()) {
    const typed = this.menuTyped(text);
    const query = menuQuery(typed);
    return query === null || this.menu.shut === typed ? [] : matching(this.commands, query);
  }

  menuAt(items) {
    return Math.max(0, Math.min(this.menu.at, items.length - 1));
  }

  menuPick(text) {
    const items = this.menuItems(text);
    const entry = items[this.menuAt(items)];
    const query = menuQuery(text)?.toLowerCase();
    return entry && ![entry.name, ...(entry.aliases ?? [])].some((name) => name.toLowerCase() === query) ? entry.name : null;
  }

  menuChanged(cx) {
    const was = this.menu.query;
    const query = menuQuery(this.menuTyped(this.compose.now));
    if (query === was) return;
    this.menu = { ...this.menu, query, at: query === null ? this.menu.at : 0 };
    if (query !== null && was === null && this.provisional()) cx.spawn(async () => this.loadCommands());
  }

  terminalOnly(text) {
    return unsupportedOf(text, this.commands ?? STARTING_LIST);
  }

  menuLoading(text = this.box.value()) {
    const typed = this.menuTyped(text);
    return Boolean(this.chat.machine) && !Array.isArray(this.commands) && menuQuery(typed) !== null && this.menu.shut !== typed;
  }

  startingState() {
    return this.chat?.attached && this.feed?.ready && !this.chat.end ? (this.starting?.state() ?? null) : null;
  }

  provisional() {
    return !this.chat.machine && !this.known.list();
  }

  loadCommands() {
    return (this.diskRead = this.readDisk());
  }

  async readDisk() {
    const io = {
      list: (dir) => readdir(dir).then((names) => names.filter((name) => typeof name === "string" && !name.startsWith(".")), () => []),
      read: (path) => readTextFile(path).catch(() => null),
    };
    const list = await readCommands(io, this.home, this.chat.cwd ?? null).catch(() => null);
    if (!list || this.closed || !this.provisional()) return;
    this.disk = provisionalList(list);
    this.commands = this.disk;
    this.pump.mark();
  }

  pickCommand(name, cx) {
    const text = `/${name} `;
    this.setDraft(text);
    this.box.set_selected_range({ start: text.length, end: text.length });
    this.box.focus();
    const terminal = this.terminalOnly(text);
    if (terminal) this.compose = { ...this.compose, note: terminalOnly(terminal) };
    cx.notify();
  }

  menuAction(act, cx) {
    const items = this.menuItems();
    if (act === "close" && this.panel) return this.closePanel(cx);
    if (!items.length && !(act === "close" && this.menuLoading())) return cx.notify();
    const at = this.menuAt(items);
    if (act === "pick") return this.pickCommand(items[at].name, cx);
    const typed = this.menuTyped();
    if (act === "close") {
      if (typed !== this.box.value()) this.showDraft(typed);
      this.menu = { ...this.menu, shut: typed, fill: null };
    } else {
      const next = (at + (act === "up" ? -1 : 1) + items.length) % items.length;
      const text = `/${items[next].name}`;
      this.showDraft(text);
      this.menu = { ...this.menu, at: next, fill: { typed, text } };
    }
    cx.notify();
  }

  newline(part, cx) {
    part.state.replace("\n");
    this.box.seen(part);
    part.prev = part.now;
    this.track();
    cx.notify();
  }

  setFiles(list) {
    this.files = list;
    this.hovered = null;
    saveFiles(this.filesAt, list, storage());
  }

  sendChat(cx, asked = null) {
    if (this.plainBox(cx)) return;
    const written = this.box.value();
    const files = this.files;
    if (asked && (asked.written !== written || JSON.stringify(asked.files) !== JSON.stringify(files))) return;
    if (!asked && !this.chat.machine && !this.commands && this.diskRead) {
      const disk = this.diskRead;
      disk.catch(() => null).then(() => this.pump.later((cx) => this.sendChat(cx, { written, files })));
      return;
    }
    const outbox = this.outbox;
    if (!withPaths(written, files).trim()) return;
    if (endsSession(written)) return this.stopSession(cx);
    const command = commandOf(written, files, { id: randomUUID(), from: this.from, at: Date.now() });
    const terminal = this.terminalOnly(written);
    const held = !outbox && !this.chat.end && !this.chat.failure && this.chat.install?.state !== "failed" ? (this.held ??= { outbox: createOutbox(), items: [] }) : null;
    const queue = outbox ?? held?.outbox;
    const refused = this.upgrading ? "upgrading" : this.chat.end ? "ended" : queue ? queue.check(command) : "detached";
    const why = refused && (NOT_SENT[refused] ?? refused);
    if (terminal || why) {
      this.compose = { ...this.compose, note: terminal ? `Not sent: ${terminalOnly(terminal)} Your text stays in the box.` : `Not sent: ${why}. Your text stays in the box.` };
      cx.notify();
      return;
    }
    if (held) {
      held.outbox.add(command);
      held.items.push({ command, text: written, paths: files });
      this.setDraft("");
      this.setFiles([]);
      this.compose = { ...this.compose, note: "Held until the chat reaches its host, then sent in order." };
      this.chatChanged({}, cx);
      return;
    }
    outbox.add(command);
    this.setDraft("");
    this.setFiles([]);
    this.compose = { ...this.compose, note: null };
    this.apply("latest");
    this.chatChanged({}, cx);
    const { id, machine } = this.chat;
    cx.spawn(async () => {
      const failed = await deliver({
        command,
        session: id,
        machine,
        ...this.hosted,
        io: this.inboxIo(),
        still: () => !this.closed,
      }).catch(() => "send-failed");
      if (!failed || this.closed) return;
      outbox.fail(command.id, failed);
      this.chatMarked({});
    });
  }

  stopSession(cx) {
    const refused = this.upgrading ? "upgrading" : this.chat.end ? "ended" : this.outbox ? null : "detached";
    if (refused) {
      this.compose = { ...this.compose, note: `Not sent: ${NOT_SENT[refused]}. Your text stays in the box.` };
      cx.notify();
      return;
    }
    const command = controlCommand("stop", undefined, { id: randomUUID(), from: this.from, at: Date.now() });
    this.setDraft("");
    this.compose = { ...this.compose, note: null };
    cx.notify();
    const { id, machine } = this.chat;
    cx.spawn(async () => {
      const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed && !this.chat.end }).catch(() => "send-failed");
      if (!failed || this.closed || this.chat.end) return;
      this.compose = { ...this.compose, note: `Not stopped: ${NOT_SENT[failed] ?? failed}.` };
      this.pump.mark();
    });
  }

  askedHere(key, now) {
    const own = chatPane(panes(), props()?.pane) ?? hostedPane(shared(HOSTED_KEY), panes(), this.chat.id);
    const { pane, rest } = takeSwitch(shared(key), own, this.chat.id, now);
    if (pane) setShared(key, rest);
    return pane;
  }

  resumeAsked(cx) {
    if (this.closed || !this.askedHere(RESUME_KEY, Date.now())) return;
    if (resumable(this.chat.end)) return this.resume(cx);
    const body = this.chat.end ? "This chat's session cannot be resumed, so it was not resumed. The chat says why." : "This chat's session still runs, so there is nothing to resume.";
    notify({ title: "Agent chat", body, level: "info" });
  }

  switchAsked(cx) {
    if (this.closed) return;
    const now = Date.now();
    const pane = this.askedHere(SWITCH_KEY, now);
    if (!pane) return;
    const { id, machine } = this.chat;
    if (this.switching || switchingNow(shared(SWITCHING_KEY), id, now)) {
      notify({ title: "Agent chat", body: switchText({ failure: "busy" }, machine), level: "info" });
      return;
    }
    setShared(SWITCHING_KEY, withSwitching(shared(SWITCHING_KEY), id, now));
    this.switching = true;
    cx.notify();
    const pump = this.pump;
    cx.spawn(async () => pump.hold(async () => {
      const chat = {
        end: () => this.chat.end,
        host: () => (this.outbox ? this.hosted?.host ?? null : null),
        folder: () => this.chat.folder ?? null,
        pid: () => this.chat.pid ?? null,
        configDir: () => this.chat.configDir ?? null,
        gone: async () => hostGone(this.chat.pid, machine, (command, args, options) => exec(command, args, options)),
        stop: async () => {
          const command = controlCommand("stop", undefined, { id: randomUUID(), from: this.from, at: Date.now() });
          return deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed && !this.chat.end }).catch(() => "send-failed");
        },
      };
      const io = { ...this.launchIo(), panes: () => panes(), spaces: () => spaces(), terminals: () => terminals(), run: (name, args) => run(name, args) };
      const outcome = await switchToTerminal({ id: this.chat.session ?? id, machine, pane, chat, io }).catch((error) => ({ failure: "error", reason: String(error?.message ?? error) }));
      this.switching = false;
      setShared(SWITCHING_KEY, withoutSwitching(shared(SWITCHING_KEY), id, Date.now()));
      if (outcome.failure && !this.closed) notify({ title: "Agent chat", body: [switchText(outcome, machine), switchNote(outcome, machine)].filter(Boolean).join(" "), level: "error" });
      else if (switchNote(outcome, machine)) notify({ title: "Agent chat", body: switchNote(outcome, machine), level: "error" });
      if (!this.closed) pump.mark();
    }));
  }

  clearDraft(cx) {
    this.setDraft("");
    this.setFiles([]);
    this.compose = { ...this.compose, note: null };
    cx.notify();
  }

  working() {
    return this.chat.hostState === "running" || this.chat.hostState === "requires_action";
  }

  queues() {
    return this.working() && this.chat.mainTurn !== false;
  }

  shownStatus(status) {
    return status === "running" && this.chat?.end?.kind === "ended" && !resumable(this.chat.end) ? "interrupted" : status;
  }

  rowStatus(status) {
    const shown = this.shownStatus(status);
    return shown === "running" && this.chat?.mainTurn === false ? "background" : shown;
  }

  liveNow() {
    return this.chat && !this.chat.end && this.working() && this.chat.mainTurn !== false ? Date.now() : null;
  }

  timing() {
    const now = this.liveNow();
    if (now === null) return false;
    return this.list.slice(windowStart(this.list.length, this.state.shown)).map((row) => callState(row.item, now)).some((call) => call?.status === "running" && call.ms !== null);
  }

  selectedQueued(action = "send-now") {
    const pending = this.list[indexOf(this.list, this.state.selected)]?.item?.pending;
    if (pending?.state === "queued") return stillQueued(pending) ? pending.qid : null;
    if (action === "send-now") return this.nextQueued();
    const queued = this.list.filter((row) => row.item?.pending?.state === "queued");
    if (queued.length > 1) this.compose = { ...this.compose, note: "Several messages are queued. Select the one to cancel, then press c." };
    return queued.length === 1 && stillQueued(queued[0].item.pending) ? queued[0].item.pending.qid : null;
  }

  nextQueued() {
    return this.list.find((row) => stillQueued(row.item?.pending))?.item.pending.qid ?? null;
  }

  cancelQueued(qid, cx) {
    const outbox = this.outbox;
    const refused = this.upgrading ? "upgrading" : this.chat.end ? "ended" : outbox ? null : "detached";
    if (refused) {
      this.compose = { ...this.compose, note: `Not cancelled: ${NOT_SENT[refused]}.` };
      cx.notify();
      return;
    }
    const command = unqueueCommand(qid, { id: randomUUID(), from: this.from, at: Date.now() });
    if (!outbox.cancel(command)) return;
    this.chatChanged({}, cx);
    const { id, machine } = this.chat;
    cx.spawn(async () => {
      const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed }).catch(() => "send-failed");
      if (!failed || this.closed) return;
      outbox.cancelFailed(command.id);
      this.cancelLine({ notCancelled: failed });
      this.chatMarked({});
    });
  }

  cancelLine(outcome) {
    if (outcome?.notCancelled) this.compose = { ...this.compose, note: `Not cancelled: ${NOT_SENT[outcome.notCancelled] ?? outcome.notCancelled}.` };
  }

  sendNow(qid, cx) {
    const outbox = this.outbox;
    const refused = this.upgrading ? "upgrading" : this.chat.end ? "ended" : outbox ? null : "detached";
    if (refused) {
      this.compose = { ...this.compose, note: `Not sent now: ${NOT_SENT[refused]}.` };
      cx.notify();
      return;
    }
    const command = sendNowCommand(qid, { id: randomUUID(), from: this.from, at: Date.now() });
    if (!outbox.rush(command)) return;
    this.chatChanged({}, cx);
    const { id, machine } = this.chat;
    cx.spawn(async () => {
      const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed }).catch(() => "send-failed");
      if (!failed || this.closed) return;
      outbox.rushFailed(command.id, failed);
      this.chatMarked({});
    });
  }

  stopTurn(cx) {
    if (this.compose.stopping || !this.working() || withPaths(this.box.value(), this.files).trim()) return;
    this.compose = { ...this.compose, stopping: true, note: null };
    this.sendControl("interrupt", undefined, cx);
  }

  controlLine(outcome) {
    if (!outcome) return;
    const why = outcome.refused && `${NOT_SENT[outcome.refused] ?? outcome.refused}${outcome.message ? `: ${outcome.message}` : ""}`;
    if (outcome.cmd !== "interrupt") {
      if (why) this.compose = { ...this.compose, note: `${CONTROL_NAMES[outcome.cmd]} not changed: ${why}.` };
      return;
    }
    const kept = Array.isArray(outcome.result?.still_queued) ? outcome.result.still_queued.length : 0;
    this.compose = { ...this.compose, stopping: false, note: why ? `Not stopped: ${why}.` : stoppedNote(kept) };
  }

  sendControl(cmd, value, cx) {
    const controls = this.controls;
    const refused = this.upgrading ? "upgrading" : this.chat.end ? "ended" : controls ? null : "detached";
    if (refused || controls.sending(cmd)) {
      if (refused) this.compose = { ...this.compose, stopping: false, note: cmd === "interrupt" ? `Not stopped: ${NOT_SENT[refused]}.` : `${CONTROL_NAMES[cmd]} not changed: ${NOT_SENT[refused]}.` };
      cx.notify();
      return;
    }
    const command = controlCommand(cmd, value, { id: randomUUID(), from: this.from, at: Date.now() });
    controls.sent(command);
    if (cmd !== "interrupt") this.compose = { ...this.compose, note: null };
    cx.notify();
    const { id, machine } = this.chat;
    cx.spawn(async () => {
      const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(), still: () => !this.closed && controls.pending(command) }).catch(() => "send-failed");
      if (!failed || this.closed || !controls.pending(command)) return;
      controls.failed(command);
      this.controlLine({ cmd, refused: failed, message: null });
      this.pump.mark();
    });
  }

  controlsReady() {
    return Boolean(this.controls) && !this.chat.end && this.starting?.state() === null;
  }

  controlValues() {
    const controls = this.controls;
    return {
      model: shownModel(this.chat.model ?? null, this.models, controls?.picked()),
      mode: this.chat.mode ?? this.initMode ?? "default",
      effort: this.chat.effort,
    };
  }

  controlOptions(key, shown) {
    if (key === "model") return this.models.map((entry) => ({ value: entry.value, label: plain(entry.label) || plain(entry.value) || "Model", on: entry.value === shown.model?.value }));
    if (key === "mode") return MODES.map((mode) => ({ value: mode, label: modeLabel(mode), on: mode === shown.mode }));
    const efforts = shown.model ? shown.model.efforts : this.models.length ? this.models.reduce((common, entry) => common.filter((level) => entry.efforts.includes(level)), EFFORTS) : [];
    return (efforts.length ? [null, ...efforts] : []).map((effort) => ({ value: effort, label: effortLabel(effort), on: effort === shown.effort }));
  }

  pickControl(key, value, cx) {
    this.picker = null;
    if (key === "mode" && CONFIRM_MODES.includes(value)) {
      this.confirming = value;
      cx.notify();
      return;
    }
    this.sendControl(CONTROL_COMMANDS[key], value, cx);
  }

  confirmMode(yes, cx) {
    const mode = this.confirming;
    this.confirming = null;
    if (yes && mode) this.sendControl("set_permission_mode", mode, cx);
    else cx.notify();
  }

  addPaths(paths, cx, from = "the drop") {
    const list = attach(this.files, paths);
    if (!list) {
      this.compose = { ...this.compose, note: `Nothing added: ${from} held no file path on this computer.` };
      cx.notify();
      return;
    }
    this.setFiles(list);
    this.compose = { ...this.compose, note: null };
    this.box.focus();
    cx.notify();
  }

  pick(cx) {
    cx.spawn(async () => {
      let paths;
      try {
        paths = await pickFiles({ prompt: "Add", multiple: true });
      } catch {
        this.compose = { ...this.compose, note: "Nothing added: the file picker failed." };
        this.pump.mark();
        return;
      }
      if (paths) this.pump.later((cx) => this.dropAnywhere(paths, cx, "the picked files"));
    });
  }

  clock(cx) {
    if (window()?.visible === false) return;
    this.observe();
    const heal = this.stick.pinned && this.list.length && !atEnd(this.scroll);
    if (this.crew().length || heal || this.timing() || this.panel) cx.notify();
    if (heal) this.recheck(cx);
  }

  recheck(cx) {
    cx.spawn(async () => {
      await this.pump.sleep(SETTLE_MS);
      this.observe();
    });
  }

  refresh() {
    this.seen = this.feed?.version ?? -1;
    this.toEnd = true;
    this.rebuild();
  }

  rebuild() {
    const start = windowStart(this.list.length, this.state.shown);
    const turns = (this.feed?.turns() ?? []).filter((turn) => !turn?.prompt?.queued);
    this.answeredHere = stillOpen(this.answeredHere, turns);
    this.list = withoutCards(rows(turns, this.state.open, this.working() && !this.chat.end), this.cards, this.answeredHere);
    const stay = (key) => (key === null || indexOf(this.list, key) !== -1 ? key : this.list.find((row) => row.item.was === key)?.key ?? key);
    this.state = { ...this.state, selected: stay(this.state.selected) };
    this.reveal = this.reveal === null ? null : stay(this.reveal);
    if (!this.stick.pinned) this.state = { ...this.state, shown: Math.max(this.state.shown, this.list.length - start) };
  }

  observe() {
    const was = this.stick.pinned;
    this.stick = follow(this.stick, this.scroll, this.asked);
    this.asked = false;
    if (!this.stick.pinned || was) return;
    this.state = { ...this.state, shown: WINDOW };
    this.toEnd = true;
  }

  settle(cx) {
    if (!this.stick.pinned) return;
    this.toEnd = true;
    cx.notify();
  }

  grab(cx) {
    if (!this.stick.pinned) return;
    this.stick = { ...this.stick, pinned: false };
    cx.notify();
  }

  wheel(event) {
    if (event?.delta?.y > 0) this.stick = { ...this.stick, pinned: false };
    else this.observe();
  }

  apply(action) {
    const before = this.state.open;
    this.state = step(this.state, action, this.list);
    if (this.state.follow) {
      this.stick = { ...this.stick, pinned: true };
      this.state = { ...this.state, shown: WINDOW };
      this.toEnd = true;
    }
    if (this.state.open !== before) this.rebuild();
    this.reveal = this.state.follow ? null : this.state.selected;
  }

  key(event, cx) {
    if (this.viewer) {
      cx.stop_propagation();
      const action = viewerKey(event);
      if (action?.close) this.closeViewer(cx);
      else if (action?.zoom) this.zoomViewer(cx);
      else if (action) this.panViewer(action.dx, action.dy, cx);
      return;
    }
    if (this.panel && event?.key === "escape") {
      cx.stop_propagation();
      this.closePanel(cx);
      return;
    }
    if (this.composing) {
      if (event?.key !== "escape") return;
      cx.stop_propagation();
      this.box.blur();
      this.h.focus();
      cx.notify();
      return;
    }
    if (this.typing) {
      if (event?.key !== "escape") return;
      cx.stop_propagation();
      this.endTyping(cx, false, true);
      return;
    }
    const card = this.activeCard();
    if (card && this.zone === "card") {
      const action = cardKey(event);
      if (!action || ((action === "left" || action === "right") && !(card.kind !== "permission" && tabbed(card)))) return;
      cx.stop_propagation();
      this.cardAct(card.id, action, cx);
      cx.notify();
      return;
    }
    const action = keyAction(event);
    const queued = action === "send-now" || action === "cancel-queued" ? this.selectedQueued(action) : null;
    if (action === "cancel-queued" && !queued) cx.notify();
    if (!action || (action === "answer" && !card) || ((action === "compose" || action === "stop") && !this.box) || (action === "session" && !this.chat) || ((action === "send-now" || action === "cancel-queued") && !queued)) return;
    cx.stop_propagation();
    if (action === "answer") this.zone = "card";
    else if (action === "compose") this.box.focus();
    else if (action === "stop") this.stopTurn(cx);
    else if (action === "session") this.togglePanel(cx);
    else if (action === "send-now") this.sendNow(queued, cx);
    else if (action === "cancel-queued") this.cancelQueued(queued, cx);
    else this.apply(action);
    cx.notify();
  }

  togglePanel(cx) {
    if (this.panel) return this.closePanel(cx);
    this.panel = { back: this.composing ? "box" : this.filesFocus?.is_focused() ? "files" : "chat" };
    this.panelFocus.focus();
    cx.notify();
  }

  closePanel(cx) {
    const back = this.chat?.end ? "chat" : this.panel?.back;
    this.panel = null;
    if (back === "box" && this.box) this.box.focus();
    else if (back === "files" && this.filesFocus) this.filesFocus.focus();
    else this.h.focus();
    cx.notify();
  }

  panelKeyDown(event, cx) {
    cx.stop_propagation();
    const act = panelKey(event);
    if (act === "close") this.closePanel(cx);
    else if (act === "open") this.openFolder(cx);
    else if (act === "pr") this.openPr(cx);
  }

  openPr(cx) {
    const url = gitFacts(this.chat).find((fact) => fact.key === "pr")?.url;
    if (!url) return;
    cx.spawn(async () => {
      const opened = await exec("/usr/bin/open", [url], { timeout: OPEN_MS }).catch(() => null);
      if (opened?.code !== 0) notify({ title: "Agent chat", body: `The pull request ${url} could not be opened.`, level: "error" });
    });
  }

  openFolder(cx) {
    const folder = linkable(this.chat.folder, this.chat.machine) ? this.chat.folder : null;
    if (!folder) return;
    cx.spawn(async () => {
      const folderFound = (await exec("/bin/test", ["-d", folder], { timeout: OPEN_MS }).catch(() => null))?.code === 0;
      const opened = folderFound ? await exec("/usr/bin/open", ["-a", "Finder", folder], { timeout: OPEN_MS }).catch(() => null) : null;
      if (opened?.code !== 0) notify({ title: "Agent chat", body: `The session's folder ${plain(folder)} could not be opened.`, level: "error" });
    });
  }

  sessionPanel(t) {
    const shown = this.controlValues();
    const facts = sessionFacts({ ...this.chat, model: shown.model?.label ?? null, mode: modeLabel(shown.mode) });
    return h_flex().id("chat-session-float").absolute().top(8).left(12).right(12).justify_end()
      .child(v_flex().id("chat-session-panel").flex_shrink(1).min_w(0).w(SESSION_WIDTH).max_h_2_3().overflow_y_scroll().p(10).gap(8).rounded(10).border_1().border_color(t.border).bg(t.raised).shadow_sm()
        .track_focus(this.panelFocus)
        .on_key_down((e, cx) => this.panelKeyDown(e, cx))
        .on_mouse_down("left", (_e, cx) => {
          cx.stop_propagation();
          this.panelFocus.focus();
          cx.notify();
        })
        .on_click((_e, cx) => cx.stop_propagation())
        .child(h_flex().items_center().justify_between().gap(8)
          .child(div().text_size(12).font_medium().text_color(t.foreground).child("Session"))
          .child(div().id("chat-session-close").px(6).rounded(6).text_size(14).text_color(t.muted).cursor_pointer()
            .accessibility_label("Close the session panel")
            .tooltip("Close · Esc")
            .hover((s) => s.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.closePanel(cx);
            })
            .child("×")))
        .children([this.sessionFacts(t, facts), ...this.panelSections(t)]));
  }

  panelSections(t) {
    const now = Date.now();
    const git = gitFacts(this.chat);
    const agents = this.feed?.ready ? sessionAgents({ tasks: this.feed.agents(), cards: this.shownCards() }) : [];
    const stats = statFacts({ stats: this.feed?.ready ? this.feed.stats() : null, started: this.chat.startedAt, stopped: this.chat.end ? this.chat.stopped : null, now });
    return [
      git.length && this.panelSection(t, "git", "Git", git.map((fact) => this.gitRow(t, fact))),
      agents.length && this.panelSection(t, "agents", "Agents", agents.map((agent) => this.panelAgent(t, agent, agentLine(agent, now)))),
      stats.length && this.panelSection(t, "stats", "Stats", stats.map((fact, at) => this.statRow(t, fact, at))),
    ].filter(Boolean);
  }

  panelSection(t, key, title, rows) {
    return v_flex().id(`chat-session-${key}`).gap(4).pt(8).border_t(1).border_color(t.border).text_size(12)
      .child(div().text_size(11).font_medium().text_color(t.dim).child(title))
      .children(rows);
  }

  panelRow(t, id, label, value) {
    return h_flex().id(id).gap(8).items_start().min_w(0)
      .child(div().flex_none().w(SESSION_LABEL_WIDTH).text_color(t.dim).child(label))
      .child(value);
  }

  gitRow(t, fact) {
    const id = `chat-session-${fact.key}`;
    if (fact.key === "machine") return this.panelRow(t, id, fact.label, div().id(`${id}-value`).flex_1().min_w(0).whitespace_normal().text_color(t.foreground).child(fact.value));
    if (fact.key === "upstream") return this.panelRow(t, id, fact.label, div().id(`${id}-value`).flex_1().min_w(0).whitespace_normal().text_color(t.foreground).child(`${fact.name} · ${fact.ahead} ahead · ${fact.behind} behind`));
    const head = [`#${fact.number}`, PR_STATES[fact.state]].filter(Boolean).join(" · ");
    const by = [fact.author, fact.comments === null ? null : `${fact.comments} ${fact.comments === 1 ? "comment" : "comments"}`].filter(Boolean).join(" · ");
    const title = fact.title ?? (fact.url ? "Open the pull request" : null);
    return this.panelRow(t, id, fact.label, v_flex().id(`${id}-value`).flex_1().min_w(0).gap(2)
      .child(div().id(`${id}-head`).text_color(t.foreground).child(head))
      .when(Boolean(title), (el) => el.child(fact.url
        ? div().id(`${id}-link`).whitespace_normal().text_color(t.accent).cursor_pointer()
          .accessibility_label(`Open pull request #${fact.number}`)
          .tooltip("Open the pull request · o")
          .hover((s) => s.text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.openPr(cx);
          })
          .child(title)
        : div().id(`${id}-title`).whitespace_normal().text_color(t.foreground).child(title)))
      .when(Boolean(by), (el) => el.child(div().id(`${id}-by`).whitespace_normal().text_color(t.dim).child(by))));
  }

  panelAgent(t, agent, line) {
    const status = this.shownStatus(line.status);
    return h_flex().id(`chat-session-agent-${agent.agentId}`).gap(6).items_center().min_w(0).pl(Number.isFinite(agent.depth) ? Math.max(0, agent.depth - 1) * 12 : 0).text_color(t.dim)
      .child(agentMark(t, `chat-session-agent-${agent.agentId}`, status))
      .child(div().id(`chat-session-agent-${agent.agentId}-name`).flex_none().max_w(CREW_NAME_WIDTH).min_w(0).truncate().text_color(t.foreground).child(line.name))
      .child(div().flex_1().min_w(0).truncate().child(say(line.what)))
      .when(status !== "done", (el) => el.child(div().id(`chat-session-agent-${agent.agentId}-status`).flex_none().text_color(line.status === "failed" || line.status === "waiting" ? t.blocked : t.dim).child(line.note ?? status)));
  }

  statRow(t, fact, at) {
    if (fact.key === "model") return h_flex().id(`chat-session-model-${at}`).gap(8).min_w(0)
      .child(div().id(`chat-session-model-${at}-name`).flex_1().min_w(0).truncate().text_color(t.dim).child(fact.label))
      .child(div().flex_none().text_color(t.foreground).child(tokenText(fact.tokens)));
    const value = fact.key === "cost" ? costText(fact.cost) : duration(fact.ms);
    return this.panelRow(t, `chat-session-${fact.key}`, fact.label, div().id(`chat-session-${fact.key}-value`).flex_1().min_w(0).text_color(t.foreground).child(value));
  }

  sessionFacts(t, facts) {
    return v_flex().id("chat-session-facts").gap(4).text_size(12)
      .children(facts.map(({ key, label, value, link }) => h_flex().id(`chat-session-${key}`).gap(8).items_start().min_w(0)
        .child(div().flex_none().w(SESSION_LABEL_WIDTH).text_color(t.dim).child(label))
        .child(link
          ? div().id(`chat-session-${key}-link`).flex_1().min_w(0).whitespace_normal().text_color(t.accent).cursor_pointer()
            .accessibility_label(`Open ${value}`)
            .tooltip("Open the folder · Enter")
            .hover((s) => s.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.openFolder(cx);
            })
            .child(value)
          : div().id(`chat-session-${key}-value`).flex_1().min_w(0).whitespace_normal().text_color(t.foreground).child(value))));
  }

  pressDown(e) {
    this.press = { at: e?.position ?? null, moved: false };
  }

  pressed() {
    const dragged = this.press?.moved === true;
    this.press = null;
    return !dragged;
  }

  click(key, cx) {
    if (!this.pressed()) return;
    this.h.focus();
    this.zone = "feed";
    this.state = { ...this.state, selected: key };
    this.apply("toggle");
    cx.notify();
  }

  drag(e) {
    const { press } = this;
    if (!press || press.moved || e?.pressed_button !== "left") return;
    const at = press.at;
    const to = e.position;
    press.moved = !at || !to || Math.hypot(to.x - at.x, to.y - at.y) > DRAG_SLOP;
  }

  async close() {
    this.closed = true;
    if (this.takeover?.declined) undecline(this.takeover.entry.terminal);
    if (this.takeover?.lingering) untake(this.takeover.entry.terminal);
    this.header?.close();
    this.pump?.close();
    if (this.block) return;
    if (this.drafting && !checking()) this.listMark(DRAFTS_KEY, false);
    if (!checking()) this.dropEmpty();
    this.source?.close();
    this.feed = null;
  }

  body(t) {
    if (this.takeover && !this.chat) return this.takeover.sessions ? this.takeoverList(t) : this.empty(t, [takeoverText(this.takeover, this.takeover.entry?.machine ?? null), strandedText(this.takeoverStranded())].filter(Boolean).join(" "));
    const note = this.chat ? chatText(this.chat) : null;
    if (note) return this.empty(t, note);
    if (!this.chat) return this.empty(t, "Use Continue in chat on a terminal to open a chat.");
    if (!this.feed) return this.empty(t, "Waiting for the session's first message.");
    if (!this.feed.ready) return this.empty(t, "Waiting for the session's first message.");
    if (!this.list.length) return this.empty(t, startingText(this.startingState()) ?? "No messages yet.");
    const start = windowStart(this.list.length, this.state.shown);
    const shown = this.list.slice(start);
    const earlier = start > 0;
    const selected = indexOf(this.list, this.state.selected);
    const follows = this.reveal === null && this.stick.pinned && (this.toEnd || !atEnd(this.scroll));
    const live = this.live();
    const at = this.reveal !== null ? indexOf(this.list, this.reveal) - start + (earlier ? 1 : 0) : follows ? shown.length + (earlier ? 1 : 0) + (live ? 1 : 0) : -1;
    if (at >= 0) this.scroll.scroll_to_item(at);
    if (follows) this.toEnd = false;
    this.asked ||= follows;
    this.reveal = null;
    return v_flex().id("chat-wheel").relative().flex_1().min_h(0).on_scroll_wheel((e) => this.wheel(e)).on_window_mouse_move((e) => this.drag(e)).child(v_flex().id("chat-rows").absolute().inset_0().pt(8).overflow_y_scroll().track_scroll(this.scroll)
      .on_size_change((_size, cx) => this.settle(cx))
      .when(earlier, (el) => el.child(div().id("chat-earlier").flex_none().py(6).text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          this.stick = { ...this.stick, pinned: false };
          this.state = { ...this.state, shown: this.state.shown + WINDOW, follow: false };
          cx.notify();
        })
        .child(`Show ${Math.min(WINDOW, start)} earlier`)))
      .children(this.rowsOf(t, shown, start, selected))
      .when(Boolean(live), (el) => el.child(this.liveRow(t, live)))
      .child(div().id("chat-end").flex_none().h(END_GAP)))
      .child(div().id("chat-scrollbar").absolute().top(0).bottom(0).right(0).w(SCROLLBAR_WIDTH)
        .on_mouse_down("left", (_e, cx) => this.grab(cx))
        .on_window_mouse_move((e, cx) => {
          if (e?.pressed_button === "left" && within(e)) this.grab(cx);
        })
        .child(Scrollbar.vertical("chat-rows").absolute().inset_0()))
      .when(!this.stick.pinned, (el) => el.child(this.latestPill(t)));
  }

  latestPill(t) {
    return h_flex().id("chat-latest-row").absolute().left(0).right(0).bottom(PILL_GAP + (this.slide.cards.length ? CARD_SHADOW_ROOM : 0)).justify_center()
      .child(h_flex().id("chat-latest").flex_none().gap(4).items_center().px(10).py(3).rounded_full().border_1().border_color(t.border).bg(t.raised).shadow_sm()
        .text_size(12).text_color(t.foreground).cursor_pointer()
        .accessibility_label("Jump to the latest message")
        .tooltip("Latest · End")
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.apply("latest");
          cx.notify();
        })
        .child(svg(LATEST_ICON).flex_none().size(12).text_color(t.foreground))
        .child("Latest"));
  }

  viewing(t) {
    const rel = this.previews.shown(this.viewer);
    if (!rel) {
      this.closeViewer();
      return div();
    }
    const size = this.previews.size(this.viewer);
    const box = this.viewBox;
    const can = zoomable(size, box);
    const at = can && this.view.zoomed ? placed(this.view, size, box) : null;
    const picture = at ? image(rel).absolute().left(at.left).top(at.top).w(size.width).h(size.height) : image(rel).absolute().inset_0().size_full();
    return v_flex().id("viewer").absolute().inset_0().bg(t.background).p(8).gap(6)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => cx.stop_propagation())
      .on_scroll_wheel((e, cx) => {
        cx.stop_propagation();
        const moved = wheelStep(e, this.uiZoom());
        this.panViewer(moved.x, moved.y, cx);
      })
      .child(h_flex().items_center().justify_between().gap(8)
        .child(div().id("viewer-hint").text_size(12).text_color(t.dim).truncate().child(viewerHint(size, box, this.view)))
        .child(div().id("viewer-close").px(8).py(2).rounded(6).text_size(16).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.closeViewer(cx);
        })
        .child(svg(CLEAR_ICON).size(16))))
      .child(div().id("viewer-image").relative().flex_1().min_h(0).w_full().overflow_hidden()
        .on_size_change((measured, cx) => this.measureViewer(measured, cx))
        .when(can, (el) => el.cursor_pointer()
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.zoomViewer(cx);
          }))
        .child(div().absolute().inset_0().flex().items_center().justify_center().text_size(12).text_color(t.dim).child("Loading"))
        .child(picture));
  }

  uiZoom() {
    const value = Number(settings()?.zoom);
    return Number.isFinite(value) && value > 0 ? value : 1;
  }

  measureViewer(measured, cx) {
    const zoom = this.uiZoom();
    const box = { width: measured.width / zoom, height: measured.height / zoom };
    if (box.width === this.viewBox?.width && box.height === this.viewBox?.height) return;
    this.viewBox = box;
    if (this.view.zoomed) {
      const size = this.previews.size(this.viewer);
      this.view = zoomable(size, box) ? pan(this.view, 0, 0, size, box) : FIT;
    }
    cx?.notify();
  }

  zoomViewer(cx) {
    this.view = toggle(this.view, this.previews.size(this.viewer), this.viewBox);
    cx?.notify();
  }

  panViewer(dx, dy, cx) {
    const size = this.previews.size(this.viewer);
    if (!this.view.zoomed || !zoomable(size, this.viewBox)) return;
    this.view = pan(this.view, dx, dy, size, this.viewBox);
    cx?.notify();
  }

  closeViewer(cx) {
    this.viewer = null;
    this.view = FIT;
    this.h.focus();
    cx?.notify();
  }

  rowsOf(t, shown, start, selected) {
    const slots = allot(shown.map((row) => this.previewCount(row)), PREVIEWS);
    const paint = fills(t);
    return shown.map((row, at) => this.row(t, row, start + at === selected, { left: slots[at] }, paint));
  }

  partsOf(item) {
    const cached = this.parts.get(item);
    if (cached && cached.text === item.detail) return cached.parts;
    const remote = Boolean(this.chat?.machine);
    const parts = pieces(item.detail, remote ? null : this.home, remote ? null : item.cwd).map((part) => (remote && part.path ? { text: part.line } : part));
    const drawn = new Set(parts.map((part) => part.path).filter(Boolean));
    const paths = !remote && item.kind === "prompt" && !textOf(item.command) ? imagePaths(item.detail).filter((path) => !drawn.has(path)) : [];
    this.parts.set(item, { text: item.detail, parts, paths });
    return parts;
  }

  pathsOf(item) {
    this.partsOf(item);
    return this.parts.get(item).paths;
  }

  viewOf(item, raw) {
    const cached = this.views.get(item);
    if (cached?.raw === raw && cached.result === item.result && cached.status === item.status && cached.detail === item.detail && cached.loaded === item.loaded) return cached.blocks;
    const blocks = detailView(item, raw);
    this.views.set(item, { raw, result: item.result, status: item.status, detail: item.detail, loaded: item.loaded, blocks });
    return blocks;
  }

  previewCount(row) {
    const { item } = row;
    const images = imagesOf(item).length;
    if (folded(item)) return row.open ? images : 0;
    if (item.kind === "question" || item.kind === "error") return 0;
    if (textOf(item.command)) return images;
    return images + this.partsOf(item).filter((part) => part.path).length + this.pathsOf(item).length;
  }

  thumb(t, id, source, slots) {
    const rel = slots.left > 0 ? this.previews.shown(source) : null;
    slots.left -= 1;
    if (!rel) return null;
    return div().id(id).relative().flex_none().size(THUMB).rounded(6).overflow_hidden().bg(t.surface).cursor_pointer()
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.h.focus();
        this.viewer = source;
        cx.notify();
      })
      .child(div().absolute().inset_0().flex().items_center().justify_center().text_size(12).text_color(t.dim).child("Loading"))
      .child(image(rel).absolute().inset_0().size(THUMB));
  }

  thumbs(t, key, images, slots) {
    return h_flex().flex_wrap().gap(6)
      .children(images.map((source, at) => this.thumb(t, `img-${key}-${at}`, source, slots) ?? div().text_size(12).text_color(t.dim).child("[image]")));
  }

  pathThumbs(t, key, paths, slots, el) {
    const shown = paths.map((path, at) => this.thumb(t, `path-${key}-${at}`, path, slots)).filter(Boolean);
    return shown.length ? el.child(h_flex().id(`paths-${key}`).flex_wrap().gap(6).children(shown)) : el;
  }

  live() {
    if (!this.feed?.ready || !this.chat) return "";
    return liveLine({ mainTurn: this.chat.mainTurn, ended: Boolean(this.chat.end), waiting: this.shownCards().length > 0, turns: this.feed.turns() });
  }

  liveRow(t, text) {
    return h_flex().id("chat-live").flex_none().w_full().max_w(MEASURE).mx_auto().min_w(0).gap(6).items_center().px(12).py(4).text_size(12).text_color(t.dim)
      .child(div().id("chat-live-mark").flex_none().frames(SPINNER, 90))
      .child(div().id("chat-live-text").min_w(0).truncate().child(text));
  }

  startingLine(t, state) {
    return h_flex().id("chat-starting").flex_none().gap(6).items_center().px(12).py(4).border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
      .child(div().flex_none().frames(SPINNER, 90))
      .child(div().min_w(0).whitespace_normal().child(startingText(state)));
  }

  takeoverList(t) {
    const over = this.takeover;
    return v_flex().id("chat-pick").flex_1().min_h(0).px(12).pt(8).gap(8)
      .child(div().id("chat-pick-note").flex_none().text_size(12).text_color(t.dim).whitespace_normal().child(takeoverText(over, over.entry?.machine ?? null)))
      .child(this.sessionList(t, over, (entry, cx) => this.takeoverPick(entry, cx), Date.now()));
  }

  empty(t, text) {
    return v_flex().id("chat-empty").flex_1().items_center().justify_center().px(24)
      .child(div().text_size(13).text_color(t.dim).text_center().child(text));
  }

  row(t, row, selected, slots = { left: 0 }, paint = fills(t)) {
    const { item, key } = row;
    const focus = selected && this.h.is_focused();
    const base = div().id(`row-${key}`).flex_none().w_full().max_w(MEASURE).mx_auto().min_w(0).pl(row.depth * 16)
      .on_size_change((_size, cx) => this.settle(cx))
      .on_mouse_down("left", (e) => this.pressDown(e))
      .on_click((_e, cx) => this.click(key, cx));
    if (folded(item)) return base.child(this.foldedRow(t, row, focus, slots));
    if (item.kind === "prompt") return base.mt(14).mb(6).child(h_flex().w_full().justify_end().child(v_flex().id(`you-${key}`).min_w(0).max_w_4_5()
      .gap(8).px(12).py(8).rounded(14).rounded_br(2).bg(paint.you).text_color(t.foreground)
      .children(textOf(item.command) ? [this.codeBlock(t, `cmd-${key}`, { text: codeFence(item.command, "bash"), code: item.command, info: "bash", type: "shell" }, 14)] : item.detail ? this.markdown(t, key, item, slots, 14) : [])
      .when(imagesOf(item).length > 0, (el) => el.child(this.thumbs(t, key, imagesOf(item), slots)))
      .when(this.pathsOf(item).length > 0, (el) => this.pathThumbs(t, key, this.pathsOf(item), slots, el))
      .when(ranWith(item), (el) => el.child(this.ranOutput(t, row)))
      .when(Boolean(item.pending), (el) => el.child(this.pendingLine(t, key, item.pending)))));
    if (item.kind === "question") return base.my(6).child(this.question(t, row));
    const nested = row.depth > 0;
    if (item.kind === "error") return base.my(4).child((nested ? v_flex().px(10) : v_flex().px(12).py(8).rounded(10).bg(t.surface)).text_size(13).text_color(t.blocked).child(plainText(`error-md-${key}`, item.detail, 13)));
    const bubble = v_flex().id(`reply-${key}`).gap(8).px(nested ? 10 : 12);
    const reply = bubble.text_color(nested ? t.muted : t.foreground).children(this.markdown(t, key, item, slots, nested ? 13 : 14));
    return base.my(4).child(bubbleOf(row) ? h_flex().w_full().justify_start().child(reply.min_w(0).max_w_4_5().py(8).rounded(14).rounded_bl(2).bg(paint.agent)) : reply);
  }

  ranOutput(t, row) {
    const shown = outputView(row.item, row.all);
    const ran = ranState(row.item.output);
    const mark = ran ? this.ranMark(t, row.key, ran) : null;
    if (!shown.blocks.length) return v_flex().gap(4).when(Boolean(mark), (el) => el.child(mark)).child(div().id(`output-${row.key}`).text_size(12).text_color(t.dim).child("No output"));
    return v_flex().id(`output-${row.key}`).px(10).py(8).gap(8).rounded(6).bg(t.surface).text_size(12).text_color(t.muted)
      .when(Boolean(mark), (el) => el.child(mark))
      .children(shown.blocks.map((block, at) => this.detailBlock(t, `${row.key}-output-${at}`, block)))
      .when(shown.more > 0, (el) => el.child(div().id(`output-more-${row.key}`).text_size(12).text_color(t.accent).cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.state = { ...this.state, selected: row.key };
          this.apply("more");
          cx.notify();
        })
        .child(`Show all, ${shown.more} more characters (m)`)));
  }

  ranMark(t, key, ran) {
    const parts = [ran.status === "error" ? "Failed" : "Done", ran.status === "error" && ran.code !== null ? `exit code ${ran.code}` : "", tookText(ran.ms)].filter(Boolean);
    return h_flex().id(`ran-${ran.status}-${key}`).gap(4).items_center().text_size(11).text_color(ran.status === "error" ? t.blocked : t.dim)
      .child(svg(markIcon(ran.status)).flex_none().size(11).text_color(markColor(t, ran.status, t.dim)))
      .child(parts.join(" · "));
  }

  pendingLine(t, key, pending) {
    const marked = ["refused", "withdrawn", "cancelled"].includes(pending.state);
    const waiting = pending.state === "sending" && Boolean(this.startingState());
    const line = div().id(waiting ? `pending-start-${key}` : `pending-line-${key}`).text_size(12).text_color(marked ? t.blocked : t.dim).whitespace_normal().child(pendingText(waiting ? { ...pending, state: "starting" } : pending, { working: this.queues(), card: Boolean(this.activeCard()) }));
    if (!stillQueued(pending)) return line;
    const link = (id, label, act) => div().id(`${id}-${key}`).flex_none().text_size(12).text_color(t.accent).cursor_pointer()
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.state = { ...this.state, selected: key };
        act(pending.qid, cx);
      })
      .child(label);
    return v_flex().gap(4).child(line).child(h_flex().gap(12).child(link("send-now", "Send now (s)", (qid, cx) => this.sendNow(qid, cx))).child(link("cancel-queued", "Cancel (c)", (qid, cx) => this.cancelQueued(qid, cx))));
  }

  markdown(t, key, item, slots, size) {
    return this.partsOf(item).map((part, at) => {
      if ("code" in part) return this.codeBlock(t, `${key}#${at}`, part, size);
      const text = () => prose(at ? `md-${key}#${at}` : `md-${key}`, part.path ? part.line : part.text, size);
      return (part.path ? this.thumb(t, `img-${key}#${at}`, part.path, slots) : null) ?? text();
    });
  }

  foldedRow(t, row, focus, slots = { left: 0 }) {
    const { item } = row;
    const status = statusText(item);
    const icon = iconOf(item);
    const call = callState(item, this.liveNow());
    const mark = this.rowStatus(item.status);
    const failure = row.open ? null : failureOf(item);
    const line = h_flex().h(24).pl(8).pr(8 + SCROLLBAR_WIDTH).gap(6).items_center().text_size(11).text_color(focus ? t.foreground : t.dim).hover((s) => s.text_color(focus ? t.foreground : t.muted))
      .child(svg(disclosure(row.open)).flex_none().size(10))
      .when(mark === "running" && !call, (el) => el.child(div().flex_none().text_color(t.working).frames(SPINNER, 90)))
      .when(mark === "interrupted" && !call, (el) => el.child(svg(markIcon(mark)).flex_none().size(CALL_MARK).text_color(markColor(t, mark, t.dim))))
      .when(Boolean(icon), (el) => el.child(svg(icon).flex_none().size(11)))
      .child(div().flex_1().min_w(0).truncate().child(say(item.summary)))
      .when(Boolean(status) && item.status !== "running", (el) => el.child(div().flex_none().text_color(item.status === "error" ? t.blocked : t.dim).child(status)))
      .when(Boolean(call), (el) => el.child(this.callMark(t, row.key, call)));
    if (!row.open) return failure ? v_flex().child(line).child(this.failureLine(t, row.key, failure)) : line;
    const raw = this.state.raw?.has(row.key) === true;
    const shown = bounded(this.viewOf(item, raw), row.all);
    const link = (id, action, text) => div().id(`${id}-${row.key}`).flex_none().text_size(12).text_color(t.accent).cursor_pointer()
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.state = { ...this.state, selected: row.key };
        this.apply(action);
        cx.notify();
      })
      .child(text);
    const links = [
      ...(rawOf(item) ? [link("raw", "raw", raw ? "Readable view (v)" : "JSON (v)")] : []),
      ...(shown.more > 0 ? [link("more", "more", `Show all, ${shown.more} more characters (m)`)] : []),
    ];
    return v_flex().child(line)
      .when(shown.blocks.length > 0, (el) => el.child(v_flex().id(`detail-${row.key}`).ml(24).mr(8).mb(6).px(10).py(8).gap(8).rounded(6).bg(t.surface).text_size(12).text_color(t.muted)
        .children(shown.blocks.map((block, at) => this.detailBlock(t, `${row.key}-${at}`, block)))))
      .when(imagesOf(item).length > 0, (el) => el.child(div().ml(24).mr(8).mb(6).child(this.thumbs(t, row.key, imagesOf(item), slots))))
      .when(links.length > 0, (el) => el.child(h_flex().ml(24).mb(6).gap(12).children(links)));
  }

  callMark(t, key, call) {
    const time = tookText(call.ms);
    const status = this.rowStatus(call.status);
    return h_flex().id(`call-${status}-${key}`).flex_none().gap(6).items_center()
      .when(Boolean(time), (el) => el.child(div().id(`took-${key}`).flex_none().text_color(t.dim).child(time)))
      .child(h_flex().id(`mark-${key}`).flex_none().w(CALL_MARK).justify_center()
        .child(status === "running" ? div().flex_none().text_color(t.working).frames(SPINNER, 90) : svg(markIcon(status)).flex_none().size(CALL_MARK).text_color(markColor(t, status, t.dim))));
  }

  failureLine(t, key, failure) {
    return div().id(`failure-${key}`).ml(24).mr(8).mb(6).px(10).py(6).rounded(6).bg(t.surface).text_size(12).text_color(t.blocked)
      .font_family("monospace").child(plainText(`failure-md-${key}`, failure.more ? `${failure.text}…` : failure.text, 12));
  }

  detailBlock(t, id, block) {
    if (block.pairs) {
      return v_flex().id(`pairs-${id}`).gap(2).children(block.pairs.map(([name, value], n) => h_flex().id(`pair-${id}-${n}`).gap(8).items_start()
        .child(div().flex_none().w(96).truncate().text_color(t.dim).child(say(name)))
        .child(div().flex_1().min_w(0).text_color(t.foreground).child(plainText(`pair-md-${id}-${n}`, value, 12)))));
    }
    const label = say(block.label);
    if (block.markdown) {
      return v_flex().gap(2)
        .when(Boolean(label), (el) => el.child(div().text_size(11).text_color(t.dim).child(label)))
        .children(fenced(block.text).map((part, at) => ("code" in part ? this.codeBlock(t, `${id}#${at}`, part, 12) : prose(at ? `detail-md-${id}#${at}` : `detail-md-${id}`, part.text, 12))));
    }
    const lang = block.json ? "json" : say(block.lang);
    const type = say(block.type) || codeType(lang);
    return this.codeFrame(t, id, label ? `${label} · ${type}` : type, block.full ?? block.text,
      lang ? prose(`detail-md-${id}`, codeFence(block.text, lang), 12) : div().px(10).py(6).font_family("monospace").child(plainText(`plain-md-${id}`, block.text, 12)));
  }

  codeBlock(t, id, { text, code, info, type }, size) {
    return this.codeFrame(t, id, say(type) || codeType(info), code, prose(`code-md-${id}`, text, size));
  }

  codeFrame(t, id, type, code, body) {
    return v_flex().id(`code-${id}`).w_full().min_w(0).rounded(6).border_1().border_color(t.border).overflow_hidden()
      .child(h_flex().id(`code-head-${id}`).gap(8).items_center().px(8).py(2).border_b(1).border_color(t.border)
        .child(div().id(`code-type-${id}`).flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(type))
        .when(Boolean(say(code)), (el) => el.child(this.copyButton(t, id, code))))
      .child(body);
  }

  copyButton(t, id, text) {
    const copied = this.copied?.id === id;
    return div().id(`copy-${id}`).flex_none().px(6).rounded(4).text_size(11).cursor_pointer()
      .text_color(copied ? t.accent : t.dim).hover((s) => s.text_color(t.foreground))
      .accessibility_label("Copy")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.copy(id, say(text), cx);
      })
      .child(copied
        ? h_flex().id(`copied-${id}`).gap(4).items_center().child(svg(icon("check")).flex_none().size(11)).child("Copied")
        : h_flex().gap(4).items_center().child(svg(icon("copy")).flex_none().size(11)).child("Copy"));
  }

  copy(id, text, cx) {
    cx.write_to_clipboard(text);
    const mark = { id };
    this.copied = mark;
    cx.notify();
    cx.timer.after(COPIED_MS, (cx) => {
      if (this.copied !== mark) return;
      this.copied = null;
      cx.notify();
    });
  }

  question(t, row) {
    const { item } = row;
    const outcome = outcomeOf(item);
    const asking = item.status === "open";
    const full = row.open || asking;
    return v_flex().px(12).py(8).gap(6).rounded(10).border_1().border_color(t.border)
      .child(h_flex().gap(6).text_size(11).text_color(t.dim)
        .when(!asking, (el) => el.child(svg(disclosure(row.open)).flex_none().size(10)))
        .child(div().flex_1().min_w(0).child(outcome.label)))
      .children((Array.isArray(item.questions) ? item.questions : []).flatMap((q, at) => (q && typeof q === "object" ? [(full ? this.askedFull : this.askedLine).call(this, t, item, q, at, replyOf(item, at), outcome.none)] : [])))
      .when(full && Boolean(outcome.why), (el) => el.child(div().text_size(12).text_color(t.muted).child(plainText(`asked-md-${item.id}-why`, outcome.why, 12))));
  }

  askedLine(t, item, q, at, reply, none) {
    return h_flex().id(`q-${item.id}-${at}`).gap(8).items_start().text_size(13)
      .child(div().flex_none().w(96).truncate().text_size(12).text_color(t.dim).child(say(q.header) || `Question ${at + 1}`))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .when(!reply && Boolean(none), (el) => el.child(div().text_color(t.dim).child(none)))
        .when(Boolean(reply?.picks.length), (el) => el.child(div().text_color(t.accent).child(plainText(`asked-md-${item.id}-${at}-picks`, reply.picks.join(" · "), 13))))
        .when(Boolean(reply?.own), (el) => el.child(div().truncate().text_color(t.foreground).child(`“${reply.own.split("\n")[0]}”`)))
        .when(Boolean(reply?.note), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(`Note: ${reply.note.split("\n")[0]}`))));
  }

  askedFull(t, item, q, at, reply, none) {
    const picked = new Set(reply?.picks ?? []);
    return v_flex().id(`q-${item.id}-${at}`).gap(4)
      .when(Boolean(say(q.header)), (el) => el.child(div().text_size(11).text_color(t.accent).child(plainText(`asked-md-${item.id}-${at}-header`, q.header, 11))))
      .child(div().text_size(14).text_color(t.foreground).child(plainText(`asked-md-${item.id}-${at}-question`, q.question, 14)))
      .children((Array.isArray(q.options) ? q.options : []).map((o, n) => h_flex().id(`q-${item.id}-${at}-${n}`).gap(6).items_start().text_size(13)
        .child(svg(icon(picked.has(o?.label) ? "check" : "dot")).flex_none().size(12).text_color(picked.has(o?.label) ? t.accent : t.dim))
        .child(div().flex_none().text_color(picked.has(o?.label) ? t.accent : t.foreground).child(plainText(`asked-md-${item.id}-${at}-label-${n}`, o?.label, 13)))
        .when(Boolean(say(o?.description)), (el) => el.child(div().flex_1().min_w(0).text_color(t.dim).child(plainText(`asked-md-${item.id}-${at}-description-${n}`, o.description, 13))))))
      .when(!reply && Boolean(none), (el) => el.child(div().text_size(12).text_color(t.dim).child(none)))
      .when(Boolean(reply?.own), (el) => el.child(div().text_size(13).text_color(t.foreground).child(plainText(`asked-md-${item.id}-${at}-own`, `Own answer: ${reply.own}`, 13))))
      .when(Boolean(reply?.note), (el) => el.child(div().text_size(12).text_color(t.muted).child(plainText(`asked-md-${item.id}-${at}-note`, `Note: ${reply.note}`, 12))))
      .when(Boolean(reply?.preview), (el) => el.child(div().px(10).py(8).rounded(6).bg(t.surface).text_size(12).font_family("monospace").text_color(t.muted).child(plainText(`asked-md-${item.id}-${at}-preview`, reply.preview, 12))));
  }

  cardFloat(t, cx) {
    const was = this.slide;
    this.slide = slideStep(was, this.shownCards(), Date.now());
    const { cards, gone, round } = this.slide;
    if (!cards.length) {
      this.unmeasured = null;
      this.unsized = null;
      return [];
    }
    const live = gone === null;
    if (live) this.slide = { ...this.slide, active: this.activeCard()?.id ?? null, keys: this.zone === "card" && !this.composing && !this.filesFocus.is_focused() };
    else if (was.gone === null) this.slideEnd(cx);
    const key = `${round}:${cards.map((card) => card.id).join(" ")}`;
    if (live && this.slide.height === null) this.awaitMeasure(cards, round, key, cx);
    const sized = !live || this.slide.height !== null || this.unsized !== round;
    this.slide = { ...this.slide, answers: new Map(cards.map((card) => [card.id, this.answers.get(card.id) ?? this.slide.answers.get(card.id)])) };
    const { keys } = this.slide;
    const active = cards.find((card) => card.id === this.slide.active) ?? null;
    const hint = div().id("chat-cards-hint").text_size(11).text_color(t.dim).whitespace_normal()
      .child(keys ? `j/k move${active?.questions && tabbed(active) ? " · ←/→ question" : ""} · Space pick · Enter answers · Esc back to chat` : this.composing ? "Press Esc to leave the message box, then a or Tab to answer" : "Press a or Tab to answer");
    return [div().id("chat-cards-float").relative().flex_none().overflow_hidden().on_window_mouse_move((e) => this.drag(e))
      .when(sized, (el) => el.h(Math.max(slideHeight(this.slide), CARD_SHADOW_ROOM + this.tuck))).mt(-CARD_SHADOW_ROOM).mb(-this.tuck)
      .transition("height", { duration: SLIDE_MS, easing: live ? "ease-out" : "ease-in" })
      .child(v_flex().id(`chat-cards:${round}`).when(sized, (el) => el.absolute().top(0).left(0).right(0)).px(12).pt(CARD_SHADOW_ROOM).pb(this.tuck ? 0 : CARD_GAP).overflow_y_scroll()
        .when(this.stageHeight > 0, (el) => el.max_h(Math.floor((this.stageHeight * 2) / 3)))
        .on_size_change((size, cx) => this.measureCards(size, cx))
        .child(column().id("chat-cards-column").gap(CARD_GAP)
          .on_mouse_down("left", (e, cx) => {
            cx.stop_propagation();
            this.pressDown(e);
            this.h.focus();
          })
          .on_click((_e, cx) => cx.stop_propagation())
          .children(cards.map((card, n) => (card.kind !== "permission" ? this.card : this.approvalCard).call(this, t, card, keys && card.id === active?.id).shadow_lg()
            .when(this.tuck > 0 && n === cards.length - 1, (el) => el.pb(CARD_PAD + this.tuck))
            .when(card.id === active?.id, (el) => el.child(hint))))))];
  }

  slideEnd(cx) {
    cx.spawn(async () => {
      await this.pump.sleep(SLIDE_MS + SLIDE_SLACK_MS);
      if (!this.closed) this.pump.mark();
    });
  }

  awaitMeasure(cards, round, key, cx) {
    if (this.unmeasured === key) return;
    this.unmeasured = key;
    cx?.spawn(async () => {
      await this.pump.sleep(MEASURE_WAIT_MS);
      if (this.closed || this.unmeasured !== key || this.slide.height !== null || this.slide.round !== round || this.slide.gone !== null || !this.slide.cards.length) return;
      const ids = cards.map((card) => card.id);
      this.trace.note("card-open", { round, cards: ids, measured: false });
      this.trace.anomaly("card-unmeasured", { round, cards: ids, ms: MEASURE_WAIT_MS });
      this.unsized = round;
      this.pump.mark();
    });
  }

  measureCards(size, cx) {
    const height = size.height / this.uiZoom();
    this.unmeasured = null;
    if (height === this.slide.height) return;
    this.trace.note("card-measure", { round: this.slide.round, height, was: this.slide.height });
    this.slide = { ...this.slide, height };
    cx.notify();
  }

  measureStage(size, cx) {
    const height = size.height / this.uiZoom();
    if (height === this.stageHeight) return;
    this.stageHeight = height;
    cx.notify();
  }

  stage(t, cx) {
    const float = this.cardFloat(t, cx);
    const lift = slideHeight(this.slide);
    if (lift !== this.lift && this.stick.pinned) this.toEnd = true;
    this.lift = lift;
    return v_flex().id("chat-stage").relative().flex_1().min_h(0)
      .on_size_change((size, cx) => this.measureStage(size, cx))
      .child(this.body(t))
      .children(float);
  }

  drawnState(card) {
    return this.slide.answers.get(card.id) ?? freshCard(card);
  }

  card(t, card, keyed) {
    const state = this.drawnState(card);
    const tab = card.unreadable ? 0 : tabOf(card, state);
    const here = (n) => keyed && state.cursor === n;
    const at = (match) => stopOf(card, match, tab);
    const button = (n, id, label) => div().id(`card-${card.id}-${id}`).px(10).py(4).rounded(6).text_size(12).cursor_pointer()
      .border_1().border_color(here(n) ? t.accent : t.border)
      .text_color(t.foreground)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.cardClick(card.id, n, "choose", cx))
      .child(label);
    const body = card.unreadable
      ? [div().id(`card-${card.id}-unreadable`).text_size(13).text_color(t.muted).whitespace_normal().child("This question is too large to show in the chat. You can cancel it.")]
      : [...(tabbed(card) ? [this.cardTabs(t, card, state, tab)] : []), this.cardQuestion(t, card, state, card.questions[tab], tab, here)];
    return v_flex().id(`card-${card.id}`).px(12).py(CARD_PAD).gap(10).rounded(SHAPE_RADIUS).border_1().border_color(keyed ? t.accent : t.border).bg(t.surface)
      .child(div().text_size(11).text_color(t.dim).child(plainText(`card-md-${card.id}-asker`, this.askedBy(card), 11)))
      .children(body)
      .when(Boolean(state.note), (el) => el.child(div().id(`card-${card.id}-note`).text_size(12).text_color(t.blocked).whitespace_normal().child(state.note)))
      .child(h_flex().gap(8)
        .when(at({ q: tab, next: true }) !== -1, (row) => row.child(button(at({ q: tab, next: true }), "next", lastOpen(card, state, tab) ? "Send answer" : "Next")))
        .child(button(at({ cancel: true }), "cancel", "Cancel question")));
  }

  askedBy(card) {
    const count = tabbed(card) ? ` ${card.questions.length} questions` : "";
    const asker = askerOf(card, this.feed?.agents());
    if (!asker) return `Claude asks${count}`;
    return `${asker.type ? `The ${asker.type} agent` : "A sub-agent"} asks${count}${asker.description ? ` · ${asker.description}` : ""}`;
  }

  cardTabs(t, card, state, tab) {
    const chip = (n, id, label) => div().id(`card-${card.id}-${id}`).px(8).py(2).rounded(6).text_size(12).cursor_pointer()
      .border_1().border_color(n === tab ? t.accent : t.border)
      .text_color(n === tab ? t.foreground : t.muted)
      .when(n === tab, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.tabClick(card.id, n, cx))
      .child(h_flex().gap(4).items_center().child(svg(icon(answered(card, state, n) ? "square-check" : "square")).flex_none().size(12)).child(label));
    return h_flex().id(`card-${card.id}-tabs`).gap(6).flex_wrap().items_center()
      .child(svg(icon("arrow-left")).flex_none().size(12).text_color(t.dim))
      .children(card.questions.map((q, n) => chip(n, `tab-${n}`, q.header || `Question ${n + 1}`)))
      .child(svg(icon("arrow-right")).flex_none().size(12).text_color(t.dim));
  }

  approvalCard(t, card, keyed) {
    const state = this.drawnState(card);
    const stops = approvalStops(card);
    const at = (match) => stops.findIndex((stop) => (match.note ? stop.note : stop.choice === match.choice));
    const here = (n) => keyed && state.cursor === n;
    const button = (choice, label) => div().id(`card-${card.id}-${choice}`).px(10).py(4).rounded(6).text_size(12).cursor_pointer()
      .border_1().border_color(here(at({ choice })) ? t.accent : t.border)
      .text_color(t.foreground)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.cardClick(card.id, at({ choice }), "choose", cx))
      .child(label);
    const asker = askerOf(card, this.feed?.agents());
    const who = !asker ? "Claude" : asker.type ? `The ${asker.type} agent` : "A sub-agent";
    const typing = this.typing?.id === card.id && this.typing.q === "deny";
    const text = state.texts.deny;
    const color = { path: t.accent, text: t.muted, del: t.blocked, add: t.ok, code: t.foreground };
    const sign = { del: "- ", add: "+ " };
    return v_flex().id(`card-${card.id}`).px(12).py(CARD_PAD).gap(8).rounded(SHAPE_RADIUS).border_1().border_color(keyed ? t.accent : t.border).bg(t.surface)
      .child(div().text_size(11).text_color(t.dim).child(plainText(`card-md-${card.id}-asker`, state.sending ? "Sending your answer…" : `${who} asks to use ${card.tool_name}${asker?.description ? ` · ${asker.description}` : ""}`, 11)))
      .child(div().text_size(14).text_color(t.foreground).child(plainText(`card-md-${card.id}-title`, card.tool_name, 14)))
      .child(card.unreadable
        ? div().id(`card-${card.id}-unreadable`).text_size(13).text_color(t.muted).whitespace_normal().child("The input of this request is too large to show in the chat. You can still allow or deny it.")
        : v_flex().id(`card-${card.id}-input`).px(8).py(6).gap(1).rounded(6).bg(t.background).text_size(12).font_family("monospace")
          .children(markRuns(card.shown.lines).map((run, n) => div().text_color(color[run.mark]).child(prose(`card-md-${card.id}-input-${n}`, literalLines(run.lines.map((line) => `${sign[line.mark] ?? ""}${line.text}`)), 12))))
          .when(card.shown.cut, (el) => el.child(div().id(`card-${card.id}-cut`).text_color(t.dim).child("… more input than the card shows"))))
      .when(card.rules.length > 0, (el) => el.child(div().id(`card-${card.id}-rules`).text_size(12).text_color(t.muted).child(plainText(`card-md-${card.id}-rules`, `Always allow saves ${card.rules.join(", ")}${card.more ? ` and ${card.more} more` : ""} to this project's local settings.`, 12))))
      .when(!state.sending, (el) => el
        .child(div().id(`card-${card.id}-note-row`).px(8).py(4).rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .when(here(at({ note: true })), (row) => row.bg(t.selected))
          .on_click((_e, cx) => this.cardClick(card.id, at({ note: true }), "choose", cx))
          .child(h_flex().gap(8).items_center()
            .child(svg(icon("pencil")).flex_none().size(13).text_color(text.trim() ? t.accent : t.dim))
            .child(typing
              ? div().id(`card-${card.id}-typing`).flex_1().min_w(0).px(6).py(2).rounded(6).border_1().border_color(t.accent).bg(t.background)
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => cx.stop_propagation())
                .child(Input.new(this.input).w_full().text_size(13).text_color(t.foreground))
              : div().flex_1().min_w(0).text_size(13).whitespace_normal().text_color(text ? t.foreground : t.dim).child(text || "Note to Claude if you deny (optional)"))))
        .when(Boolean(state.note), (n) => n.child(div().id(`card-${card.id}-note`).text_size(12).text_color(t.blocked).whitespace_normal().child(state.note)))
        .child(h_flex().gap(8).flex_wrap()
          .child(button("allow", "Allow once"))
          .when(card.always, (row) => row.child(button("always", "Always allow")))
          .child(button("deny", "Deny"))
          .child(button("stop", "Deny and stop"))));
  }

  cardQuestion(t, card, state, q, at, here) {
    const other = stopOf(card, { q: at, other: true }, at);
    const typing = this.typing?.id === card.id && this.typing.q === at;
    const row = (n, action = "toggle") => div().id(`card-${card.id}-stop-${n}`).px(8).py(4).rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(here(n), (el) => el.bg(t.selected))
      .on_click((_e, cx) => this.cardClick(card.id, n, action, cx));
    return v_flex().id(`card-${card.id}-q-${at}`).gap(4)
      .when(Boolean(q.header), (el) => el.child(div().text_size(11).text_color(t.accent).child(plainText(`card-md-${card.id}-header-${at}`, q.header, 11))))
      .child(div().text_size(14).text_color(t.foreground).child(plainText(`card-md-${card.id}-question-${at}`, q.question, 14)))
      .child(div().text_size(11).text_color(t.dim).child(q.multiSelect ? "Choose any" : "Choose one"))
      .children(q.options.map((o, n) => {
        const picked = state.picks[at].includes(n);
        return row(stopOf(card, { q: at, option: n }, at), q.multiSelect ? "toggle" : "choose").child(h_flex().gap(8).items_start()
          .child(svg(icon(q.multiSelect ? (picked ? "square-check" : "square") : (picked ? "circle-dot" : "circle"))).flex_none().size(13).text_color(picked ? t.accent : t.dim))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().text_size(13).text_color(t.foreground).child(plainText(`card-md-${card.id}-label-${at}-${n}`, o.label, 13)))
            .when(Boolean(o.description), (el) => el.child(div().text_size(12).text_color(t.muted).child(plainText(`card-md-${card.id}-description-${at}-${n}`, o.description, 12))))
            .when(typeof o.preview === "string", (el) => el.child(div().mt(4).px(8).py(6).rounded(6).bg(t.background).text_size(12).font_family("monospace").text_color(t.muted).child(plainText(`card-md-${card.id}-preview-${at}-${n}`, o.preview, 12))))));
      }))
      .child(row(other).child(h_flex().gap(8).items_center()
        .child(svg(icon("pencil")).flex_none().size(13).text_color(state.texts[at].trim() ? t.accent : t.dim))
        .child(typing
          ? div().id(`card-${card.id}-input`).flex_1().min_w(0).px(6).py(2).rounded(6).border_1().border_color(t.accent).bg(t.background)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => cx.stop_propagation())
            .child(Input.new(this.input).w_full().text_size(13).text_color(t.foreground))
          : div().flex_1().min_w(0).text_size(13).whitespace_normal().text_color(state.texts[at] ? t.foreground : t.dim).child(state.texts[at] || "Type your own answer"))));
  }

  focusChips(at, cx) {
    this.chipAt = at ?? this.files.length - 1;
    this.filesFocus.focus();
    cx.notify();
  }

  removeChip(at, cx) {
    this.setFiles(detach(this.files, at));
    cx.notify();
  }

  leaveChips(cx) {
    this.chipAt = null;
    this.box.focus();
    cx.notify();
  }

  chipKeyDown(event, cx) {
    cx.stop_propagation();
    if (this.panel && event?.key === "escape") return this.closePanel(cx);
    const action = chipKey(event);
    if (!action) return;
    const step = chipStep(this.files.length, this.chipAt, action);
    if (step.remove !== undefined) this.removeChip(step.remove, cx);
    if (step.back || !this.files.length) return this.leaveChips(cx);
    this.chipAt = step.at;
    cx.notify();
  }

  chipRow(t, id, list) {
    const keyed = this.chipAt !== null && this.filesFocus.is_focused();
    return v_flex().id(id).gap(4)
      .track_focus(this.filesFocus)
      .on_key_down((e, cx) => this.chipKeyDown(e, cx))
      .child(h_flex().flex_wrap().gap(6).children(list.map((path, at) => this.chip(t, `${id}-${at}`, path, keyed && this.chipAt === at, at))))
      .when(keyed, (el) => el.child(div().text_size(11).text_color(t.dim).child("←/→ pick · Backspace removes · Esc back to typing")));
  }

  chip(t, id, path, selected, at) {
    const rel = PICTURE.test(path) ? this.previews.shown(path) : null;
    return div().id(id).relative().flex_none().h(CHIP).rounded(6).overflow_hidden().border_1().border_color(selected ? t.accent : t.border).bg(t.surface).cursor_pointer()
      .tooltip(path)
      .on_hover((hovered, cx) => {
        if (hovered) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      })
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.focusChips(at, cx);
      })
      .child(rel
        ? image(rel).size(CHIP)
        : h_flex().h_full().px(8).gap(6).items_center()
          .child(svg(FILE_ICON).flex_none().size(16))
          .child(div().min_w(0).max_w(CHIP_NAME_WIDTH).truncate().text_size(12).text_color(t.foreground).child(fileName(path))))
      .when(selected || this.hovered === id, (el) => el.child(div().id(`${id}-remove`).absolute().top(2).right(2).size(18).rounded(9).flex().items_center().justify_center()
        .bg(t.background).border_1().border_color(t.border).text_size(12).text_color(t.foreground).cursor_pointer()
        .tooltip("Remove")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.removeChip(at, cx);
        })
        .child("×")));
  }

  crew() {
    if (!this.feed?.ready) return [];
    const now = Date.now();
    const shown = this.shownCards();
    const sent = this.cards.filter((card) => !shown.includes(card));
    const all = this.feed.turns();
    const turns = Array.isArray(all) ? all.map((turn) => (Array.isArray(turn?.items) ? { ...turn, items: turn.items.filter((item) => !hiddenQuestion(item, sent, this.answeredHere)) } : turn)) : all;
    return sessionCrew({ turns, stat: this.feed.lead(), state: this.chat.end ? "idle" : sent.length && !shown.length ? "running" : this.chat.hostState, cards: shown, tasks: this.feed.agents(), now });
  }

  entryShown() {
    return this.backOffered() || Boolean(this.chat && (this.switching || !this.chat.end || this.chat.end.kind === "ended"));
  }

  docks(crew) {
    return this.entryShown() || crew.length > 0;
  }

  dock(t, crew) {
    return this.docks(crew) ? [v_flex().id("chat-dock").relative().min_h(0).bg(t.background)
      .child(v_flex().id("chat-dock-shadow").absolute().left(0).right(0).top(-DOCK_SHADOW_ROWS).h(DOCK_SHADOW_ROWS).children(DOCK_SHADOW.map((color, n) => div().id(`chat-dock-shadow-${n}`).h(1).bg(color))))
      .children([...this.entry(t, crew), ...(crew.length ? this.strip(t, crew, this.composerShown()) : [])])] : [];
  }

  composerShown() {
    return this.entryShown() && !this.backOffered() && !this.switching && !this.chat.end;
  }

  entry(t, crew) {
    if (!this.entryShown()) return [];
    if (this.backOffered()) return [h_flex().id("chat-back").flex_none().px(12).py(8).border_t(1).border_color(t.border).child(div().flex_1())
      .child(this.endButton(t, "chat-back-terminal", "Back to terminal", Boolean(this.takeover?.backing), (cx) => this.backToTerminal(cx)))];
    if (this.switching) return [h_flex().id("chat-switching").flex_none().gap(6).items_center().px(12).py(8).border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
      .child(div().flex_none().frames(SPINNER, 90))
      .child(div().min_w(0).whitespace_normal().child("Opening Claude Code in a terminal in this pane's place…"))];
    if (this.chat.end) return [this.endBar(t)];
    const link = this.chat.link === false ? [div().id("chat-link").flex_none().px(12).py(4).border_t(1).border_color(t.border).text_size(12).text_color(t.blocked).child("Reconnecting…")] : [];
    return [...link, this.composer(t, crew)];
  }

  endBar(t) {
    const { end, resume, machine } = this.chat;
    const offered = resumable(end);
    const listed = offered ? [] : unsentShown(end);
    const whole = offered ? [] : unsentList(end.unsent).map((item) => [item.text, ...item.paths].join("\n"));
    const kept = !offered ? listed.length : this.chat.put ? 0 : this.leftOver(end.unsent).length;
    const note = resume?.failure ? resumeText(resume.failure, machine) : resume?.busy ? installText(resume.install, machine) ?? "Resuming the session…" : null;
    return v_flex().id("chat-ended").flex_none().px(12).py(8).border_t(1).border_color(t.border).child(column().gap(6)
      .child(h_flex().gap(8).items_center()
        .child(div().id("chat-ended-reason").flex_1().min_w(0).text_size(12).text_color(t.foreground).child(plainText("chat-ended-reason-md", endText(end, kept), 12)))
        .when(offered, (el) => el.child(this.endButton(t, "chat-resume", "Resume", resume?.busy, (cx) => this.resume(cx))))
        .when(end.reason === "session-not-found", (el) => el.child(this.endButton(t, "chat-new", "New chat", this.chat.fresh, (cx) => this.newChat(cx)))))
      .children(listed.map((text, n) => this.codeBlock(t, `chat-ended-unsent-${n}`, { text: codeFence(text), code: whole[n], info: "" }, 12)))
      .when(Boolean(note), (el) => el.child(div().id("chat-ended-note").text_size(12).text_color(resume?.failure ? t.blocked : t.dim).child(plainText("chat-ended-note-md", note, 12)))));
  }

  endButton(t, id, label, busy, act) {
    return div().id(id).flex_none().px(10).py(4).rounded(6).border_1().border_color(t.border).text_size(12)
      .text_color(busy ? t.dim : t.foreground)
      .accessibility_label(label)
      .disabled(Boolean(busy))
      .when(!busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        act(cx);
      })
      .child(busy ? div().text_color(t.dim).frames(SPINNER, 90) : label);
  }

  composeKey(event, cx) {
    const act = boxKey(event);
    if (act === "files") return this.chipsKey(cx);
    if (!act) return;
    cx.stop_propagation();
    if (act === "pick") this.pick(cx);
    else this.clearDraft(cx);
  }

  chipsKey(cx) {
    if (!this.files.length) return;
    cx.stop_propagation();
    this.focusChips(undefined, cx);
  }

  composer(t, crew) {
    const { stopping, note } = this.compose;
    const text = this.box.value();
    const send = sendButton({ stopping, text: withPaths(text, this.files), working: this.working(), queues: this.queues() });
    const button = (id, icon, name, tip, enabled, act) => div().id(id).flex_none().size(26).rounded(6).flex().items_center().justify_center().cursor_pointer()
      .text_color(enabled ? t.foreground : t.dim)
      .accessibility_label(name)
      .disabled(!enabled)
      .tooltip(tip)
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        act(cx);
        cx.notify();
      })
      .child(icon ? svg(icon).flex_none().size(16).text_color(enabled ? t.foreground : t.dim) : div().text_size(14).text_color(t.dim).frames(SPINNER, 90));
    const sendIcon = stopping ? null : SEND_ICONS[send.label];
    const items = this.menuItems(text);
    const loading = this.menuLoading(text);
    const branch = this.chat.branch;
    const heading = crew.length ? sessionHeading(crew, this.shownCards()) : null;
    const blocks = this.box.parts.length > 1;
    const keys = (this.blockKeys = blocks ? this.box.keys() : { up: false, down: false });
    return v_flex().id("chat-composer").flex_none().px(12).pt(4).pb(8).child(column().gap(6)
      .when(Boolean(note), (el) => el.child(div().id("chat-composer-note").text_size(12).text_color(t.blocked).child(plainText("chat-composer-note-md", note, 12))))
      .child(this.controlPanels(t))
      .when(items.length > 0, (el) => el.child(this.commandList(t, items)))
      .when(loading, (el) => el.child(div().id("chat-commands-loading").px(8).py(3).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12).text_color(t.dim).child("Loading this session's commands…")))
      .child(v_flex().id("chat-compose-field").px(10).pt(8).pb(6).gap(6).rounded(SHAPE_RADIUS).border_1().border_color(this.composing ? t.accent : t.border).bg(t.surface)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => this.box.focus())
        .when(keys.up, (el) => el.key_context(BLOCK_KEYS.up.context).on_action(BLOCK_KEYS.up.action, (_e, cx) => this.blockMove(-1, cx)))
        .when(this.files.length > 0, (el) => el.child(div().pt(2).child(this.chipRow(t, "chat-files", this.files))))
        .child(div().id("chat-compose-box").relative().w_full().min_w(0).p(COMPOSE_PAD)
          .on_key_down((e, cx) => this.composeKey(e, cx))
          .when(items.length > 0 || loading, (el) => Object.entries(MENU_ACTIONS).reduce((box, [act, action]) => box.on_action(action, (_e, cx) => this.menuAction(act, cx)), el.key_context(MENU_CONTEXT)))
          .when(keys.down, (el) => el.key_context(BLOCK_KEYS.down.context).on_action(BLOCK_KEYS.down.action, (_e, cx) => this.blockMove(1, cx)))
          .when(blocks, (el) => el.on_key_up((e, cx) => this.blockKeyUp(e, cx)).on_modifiers_changed((_e, cx) => this.blockSync(cx)).on_window_mouse_up("left", (_e, cx) => this.blockSync(cx)))
          .children(this.box.shown().map((part) => this.composePart(t, part, this.box.parts.indexOf(part))))
          .when(!text, (el) => el.child(div().id("chat-compose-hint").absolute().top(COMPOSE_PAD).left(COMPOSE_PAD).right(COMPOSE_PAD).truncate().text_size(COMPOSE_TEXT).line_height(COMPOSE_LINE).text_color(t.dim).child(COMPOSE_HINT))))
        .child(h_flex().id("chat-composer-row").gap(2).items_center().min_w(0)
          .child(button("chat-compose-files", PAPERCLIP_ICON, "Attach files", "Attach files · ⌘O, or drop them anywhere · ⌥⇥ moves to them", true, (cx) => this.pick(cx)))
          .child(this.controlChips(t))
          .children(this.usageMeter(t))
          .child(div().flex_1())
          .child(button("chat-compose-session", SESSION_ICON, this.panel ? "Close the session panel" : "Open the session panel", "Session · p in the chat", true, (cx) => this.togglePanel(cx)).when(Boolean(this.panel), (el) => el.bg(t.hover)))
          .when(Boolean(text || this.files.length), (el) => el.child(button("chat-compose-clear", CLEAR_ICON, "Clear the message", "Clear · ⌘⇧⌫", true, (cx) => this.clearDraft(cx))))
          .child(this.sendButton(t, sendIcon, send, (cx) => (send.act === "stop" ? this.stopTurn(cx) : this.sendChat(cx))))))
      .when(Boolean(heading || branch), (el) => el.child(h_flex().id("chat-composer-foot").gap(8).items_center().min_w(0).px(4).text_size(11).text_color(t.dim)
        .when(Boolean(heading), (row) => row.child(div().id("chat-agents").flex_shrink(1).min_w(0).truncate().child(heading)))
        .child(div().flex_1())
        .when(Boolean(branch), (row) => row.child(h_flex().id("chat-branch").flex_shrink(1).min_w(0).gap(4).items_center()
          .tooltip("The session folder's git branch")
          .child(svg(BRANCH_ICON).flex_none().size(12).text_color(t.dim))
          .child(div().id("chat-branch-name").min_w(0).truncate().child(branch)))))));
  }

  composePart(t, part, at) {
    const input = Textarea.new(part.state).id(at ? `chat-compose-input-${at}` : "chat-compose-input").w_full().p(0).text_size(COMPOSE_TEXT).line_height(COMPOSE_LINE).text_color(t.foreground);
    if (part.kind === "text") return input;
    return div().id(`chat-compose-code-${at}`).w_full().min_w(0).my(4).px(8).py(6).rounded(6).border_1().border_color(t.border).bg(t.background)
      .when(part.state.value() === "", (el) => el.key_context(BLOCK_KEYS.backspace.context).on_action(BLOCK_KEYS.backspace.action, (_e, cx) => this.blockBack(cx)))
      .child(input.font_family("monospace"));
  }

  sendButton(t, icon, send, act) {
    const enabled = Boolean(send.act);
    return div().id("chat-compose-send").flex_none().size(28).rounded(8).flex().items_center().justify_center()
      .bg(enabled ? t.foreground : t.hover)
      .accessibility_label(send.label)
      .disabled(!enabled)
      .tooltip(SEND_TIPS[send.label] ?? send.label)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        act(cx);
        cx.notify();
      })
      .child(icon ? svg(icon).flex_none().size(16).text_color(enabled ? t.background : t.dim) : div().text_size(14).text_color(t.dim).frames(SPINNER, 90));
  }

  usageMeter(t) {
    const result = this.feed?.result?.() ?? null;
    const { used, ring, cost } = usageShown({ tokens: this.feed?.lead?.()?.tokens, window: result?.window, cost: result?.cost });
    if (used === null && cost === null) return [];
    return [h_flex().id("chat-usage").flex_none().ml(4).gap(6).items_center().text_size(12).text_color(t.dim)
      .when(used !== null, (el) => el.child(h_flex().id("chat-usage-context").gap(4).items_center()
        .tooltip("Context used")
        .accessibility_label(`${used}% of the context used`)
        .child(svg(ringIcon(ring)).flex_none().size(14).text_color(t.dim))
        .child(`${used}%`)))
      .when(cost !== null, (el) => el.child(div().id("chat-usage-cost").tooltip("Session cost, as Claude Code reports it").accessibility_label(`Session cost ${cost}`).child(cost)))];
  }

  controlChips(t) {
    const shown = this.controlValues();
    const live = this.controlsReady();
    const labels = { model: plain(shown.model?.label) || "Model", effort: effortShort(shown.effort), mode: plain(modeLabel(shown.mode)) || "Mode" };
    const chip = (key) => {
      const busy = Boolean(this.controls?.sending(CONTROL_COMMANDS[key]));
      const ink = this.picker === key ? t.foreground : t.dim;
      return h_flex().id(`chat-control-${key}`).flex_shrink(1).min_w(0).max_w(180).px(6).py(2).gap(4).items_center().rounded(6)
        .text_size(12).text_color(ink)
        .accessibility_label(CONTROL_NAMES[CONTROL_COMMANDS[key]])
        .tooltip(CONTROL_NAMES[CONTROL_COMMANDS[key]])
        .disabled(!live)
        .when(live, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!live) return;
          this.picker = this.picker === key ? null : key;
          this.confirming = null;
          cx.notify();
        })
        .child(svg(CONTROL_ICONS[key]).flex_none().size(13).text_color(ink))
        .child(div().id(`chat-control-${key}-label`).min_w(0).truncate().child(labels[key]))
        .child(busy ? div().flex_none().text_color(t.dim).frames(SPINNER, 90) : svg(CHEVRON_ICON).flex_none().size(12).text_color(t.dim));
    };
    return h_flex().id("chat-control-row").flex_shrink(1).min_w(0).gap(2).items_center().child(chip("model")).child(chip("effort")).child(chip("mode"));
  }

  controlPanels(t) {
    const shown = this.controlValues();
    const live = this.controlsReady();
    const waiting = !live && !this.chat.end;
    const options = this.picker && live ? this.controlOptions(this.picker, shown) : [];
    return v_flex().id("chat-controls").gap(4)
      .when(Boolean(this.picker && live), (el) => el.child(v_flex().id("chat-control-list").py(4).rounded(8).border_1().border_color(t.border).bg(t.background)
        .when(!options.length, (list) => list.child(div().id("chat-control-empty").px(8).py(3).text_size(12).text_color(t.dim).child(NO_OPTIONS[this.picker])))
        .children(options.map((option, n) => h_flex().id(`chat-control-option-${n}`).px(8).py(3).gap(8).items_center().text_size(12).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.pickControl(this.picker, option.value, cx);
          })
          .child(div().flex_none().w(12).text_color(t.accent).child(option.on ? "✓" : ""))
          .child(div().id(`chat-control-option-${n}-label`).flex_1().min_w(0).truncate().child(option.label))))))
      .when(Boolean(this.confirming && live), (el) => el.child(this.modeConfirm(t)))
      .when(waiting, (el) => el.child(div().id("chat-controls-wait").px(4).min_w(0).text_size(12).text_color(t.dim).whitespace_normal().child("You can change the model, effort and mode once Claude Code has started.")));
  }

  modeConfirm(t) {
    const mode = this.confirming;
    const button = (id, label, yes) => div().id(id).flex_none().px(10).py(4).rounded(6).border_1().border_color(t.border).text_size(12).text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.confirmMode(yes, cx);
      })
      .child(label);
    return h_flex().id("chat-control-confirm").gap(8).items_center().px(8).py(6).rounded(8).border_1().border_color(t.blocked).bg(t.background).text_size(12).text_color(t.foreground)
      .child(div().flex_1().min_w(0).whitespace_normal().child(MODE_WARNINGS[mode]))
      .child(button("chat-control-confirm-yes", `Switch to ${modeLabel(mode)}`, true))
      .child(button("chat-control-confirm-no", "Cancel", false));
  }

  commandList(t, items) {
    const at = this.menuAt(items);
    const { start, end } = menuShown(items.length, at);
    return v_flex().id("chat-commands").py(4).rounded(8).border_1().border_color(t.border).bg(t.background)
      .children(items.slice(start, end).map((entry, n) => h_flex().id(`chat-command-${start + n}`).px(8).py(3).gap(8).items_center().text_size(12).cursor_pointer()
        .when(start + n === at, (el) => el.bg(t.hover))
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => {
          cx.stop_propagation();
          this.pickCommand(entry.name, cx);
        })
        .child(div().flex_none().font_medium().text_color(entry.unsupported ? t.dim : t.foreground).child(`/${entry.name}`))
        .when(Boolean(entry.description), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(entry.description)))
        .when(Boolean(entry.unsupported), (el) => el.child(div().id(`chat-command-terminal-${start + n}`).flex_none().text_size(11).text_color(t.dim).child("Terminal only")))
        .when(Boolean(entry.provisional), (el) => el.child(div().id(`chat-command-provisional-${start + n}`).flex_none().text_size(11).text_color(t.dim).child("Not confirmed yet")))))
      .child(div().id("chat-commands-hint").px(8).pt(2).text_size(11).text_color(t.dim).child(`${items.length === 1 ? "1 command" : `${items.length} commands`} · ↑/↓ move · Tab or Enter picks · Esc closes`));
  }

  strip(t, crew, headed) {
    const now = Date.now();
    return [
      ...(headed ? [] : [div().id("chat-agents").flex_none().px(12).pt(CREW_PAD).pb(2).border_t(1).border_color(t.border).text_size(11).text_color(t.dim).child(column().child(sessionHeading(crew, this.shownCards())))]),
      v_flex().id("chat-agents-list").flex_shrink(1).min_h(0).max_h(CREW_ROWS * CREW_ROW_HEIGHT + CREW_PAD).px(12).pb(CREW_PAD).overflow_y_scroll()
        .child(column().children(crew.map((agent) => this.crewRow(t, agent, agentLine(agent, now))))),
    ];
  }

  crewRow(t, agent, line) {
    const status = this.shownStatus(line.status);
    return h_flex().id(`agent-${agent.agentId}`).flex_none().h(CREW_ROW_HEIGHT).pl(Number.isFinite(agent.depth) ? Math.max(0, agent.depth - 1) * 12 : 0).gap(6).items_center().text_size(12).text_color(t.dim)
      .child(agentMark(t, `agent-${agent.agentId}`, status))
      .child(svg(iconOf({ kind: "agent" })).flex_none().size(12))
      .child(div().id(`agent-${agent.agentId}-name`).flex_none().max_w(CREW_NAME_WIDTH).min_w(0).truncate().text_color(t.foreground).child(line.name))
      .child(div().flex_1().min_w(0).truncate().child(say(line.what)))
      .when(status !== "running" && status !== "done", (el) => el.child(div().id(`agent-${agent.agentId}-status`).flex_none().text_color(status === "interrupted" ? t.dim : t.blocked).child(line.note ?? status)))
      .child(div().id(`agent-${agent.agentId}-tokens`).flex_none().w(CREW_TOKENS_WIDTH).text_right().when(Boolean(line.tokens), (el) => el.child(line.tokens)))
      .child(div().id(`agent-${agent.agentId}-spent`).flex_none().w(CREW_COST_WIDTH).text_right().when(Boolean(line.spent), (el) => el.child(line.spent)).when(Boolean(spentTip(line)), (el) => el.tooltip(spentTip(line))))
      .child(div().id(`agent-${agent.agentId}-ran`).flex_none().w(CREW_RAN_WIDTH).text_right().when(Boolean(line.ran), (el) => el.child(line.ran)));
  }

  render(cx) {
    if (this.block) return div().id("agent-chat-block").size_full();
    if (this.drafting) return this.draftView();
    if (this.launcher) return this.continuing ? this.continueView() : div();
    const t = palette(theme());
    this.observe();
    if (this.feed && this.feed.version !== this.seen) this.refresh();
    const starting = this.startingState();
    const between = Boolean(starting && this.list?.length);
    const crew = this.crew();
    this.tuck = !between && this.docks(crew) ? CARD_TUCK : 0;
    return v_flex().id("agent-chat").relative().size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground)
      .track_focus(this.h)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_mouse_down("left", () => this.h.focus())
      .when(Boolean(this.box), (el) => el.on_drop((event, cx) => this.dropAnywhere(event?.paths, cx)))
      .child(this.stage(t, cx))
      .when(between, (el) => el.child(this.startingLine(t, starting)))
      .children(this.dock(t, crew))
      .when(Boolean(this.panel && this.chat), (el) => el.child(this.sessionPanel(t)))
      .when(Boolean(this.viewer), (el) => el.child(this.viewing(t)));
  }
}
