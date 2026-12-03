import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle, Scrollbar, Textarea, TextareaState, TextView } from "gpui-base";
import { agents, appHome, checking, closeOverlay, exec, focused, hc, home, nextCommand, notify, panes, pickFiles, playSound, props, readTextFile, run, setShared, settings, shared, spaces, terminals, theme, watchFolder, window, writeTextFile } from "herdr";
import { exists, mkdir, readFile, readdir, rmdir, unlink, writeFile } from "fs/promises";
import { Buffer } from "buffer";
import { createHash, randomUUID } from "crypto";
import { attach, chipKey, chipStep, detach, fileName, filesKey, saveFiles, savedFiles, withPaths } from "./attach.js";
import { outcomeOf, replyOf } from "./asked.js";
import { crewHeading, leadAgent, rowsKey, runningRows } from "./doing.js";
import { createFeed, fileChips } from "./feed.js";
import { createReader } from "./transcript.js";
import { BEAT_MS, LATEST_KEY, LOAD_MS, PANES_KEY, READ_MS, STUCK_MS, SWEEP_MS, after, alertFor, answerFor, answerOf, answered, attachTo, beatDoc, cardKey, cardStep, chatPane, detachFrom, foreign, freshState, hiddenWhy, latestAsk, listed, newChatPane, noted, orphaned, ownPane, ownText, paneRecord, panelId, questionsTouched, remember, readQuestion, settled, stopOf, stops, tabbed, tabPane, toTab, toTerminal, typed, unsentWhy, withFiles, within, withoutCards, zoomedIn } from "./card.js";
import { createInstaller, installText } from "./install.js";
import { START_KEY, UUID, absolute, chatText, createStarting, endText, launchChat, offerStart, resumable, resumeChat, resumeText, sessionOf, showsHost, startingText, takeStart, unsentList, unsentShown } from "./launch.js";
import { HOST_MS, readHost } from "./hostview.js";
import { HOSTED_KEY, SWITCHING_KEY, SWITCH_KEY, SWITCH_MS, SWITCH_STEP_MS, TAKEOVER_KEY, TAKING_KEY, closeTerminal, hostPid, hostedPane, retaking, switchTerminal, switchText, switchToChat, switchToTerminal, switchingNow, takeSwitch, takeTakeover, takeoverText, tookOver, withHosted, withSwitching, withoutSwitching, withoutTaking } from "./switch.js";
import { agoText, claudeState, continueTarget, continueText, findSession, promptLine } from "./continue.js";
import { commandOf, createOutbox, deliver } from "./outbox.js";
import { CONFIRM_MODES, EFFORTS, MODES, controlCommand, createControls, effortLabel, effortOf, modeLabel, modelsOf, shownModel } from "./controls.js";
import { answerCommand, approvalCommand, askerOf, cancelCommand, createRequests } from "./requests.js";
import { approvalStep, approvalStops, freshApproval, withNote } from "./approval.js";
import { createSource, streamSink } from "./source.js";
import { createTasks, sessionCrew, sessionHeading } from "./tasks.js";
import { createStream } from "./stream.js";
import { TYPE_MS, call, typeAnswer, typeCancel } from "./dialog.js";
import { AMEND, AWAY_TICKS, awayNow, blockedOn, callDone, headline, showsNow, callItem, callText, freshPermission, lasting, permissionStep, permissionStops, promptOf, readPermission, typePermission } from "./permission.js";
import { BUILT_IN, STARTING_LIST, endsSession, isCommand, isCommandsChanged, matching, menuOf, menuQuery, menuShown, provisionalList, readCommands, sessionCommands, unsupportedOf } from "./commands.js";
import { COMPOSE_ROWS, afterEnter, boxKey, draftKey, earlyWhy, ranWhy, sendArgs, sendButton, sendNowArgs, sentTexts, sentWhy, statusWhy, stopArgs, stoppedWhy, stopWhy } from "./composer.js";
import { FOLDER, createPreviews } from "./preview.js";
import { REFRESH_MS, fleeting, keepFiles, lostNote, refreshKept } from "./keep.js";
import { FIT, pan, placed, toggle, viewerHint, viewerKey, wheelStep, zoomable } from "./viewer.js";
import { CREW_ROWS, PICTURE, PREVIEWS, THUMB, WINDOW, activity, allot, atEnd, bounded, bridgeTouched, claudeIn, crewLine, codeFence, detailView, folded, follow, iconOf, indexOf, inert, keyAction, latest, outputView, palette, pickSession, pieces, plainName, ranWith, rawOf, rows, say, statusText, step, terminalOf, touches, windowStart } from "./panel.js";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SYNC_MS = 5000;
export const CATCH_UP_MS = 60000;
const CLOCK_MS = 1000;
const ZOOM_MS = 250;
const SETTLE_MS = 120;
const SPLIT_MS = 500;
const SPLIT_STEP_MS = 50;
const CREW_ROW_HEIGHT = 22;
const CREW_NAME_WIDTH = 140;
const CREW_PAD = 6;
const MEASURE = 620;
const CHIP = 64;
const HOST_HEIGHT = 240;
const CHIP_NAME_WIDTH = 120;
const FILE_ICON = "mods/agent-chat/file.svg";
const PAPERCLIP_ICON = "mods/agent-chat/paperclip.svg";
const CLEAR_ICON = "mods/agent-chat/x.svg";
const SEND_ICONS = { Send: "mods/agent-chat/arrow-up.svg", Queue: "mods/agent-chat/clock.svg", Stop: "mods/agent-chat/square.svg" };
const COMPOSE_HINT = "Message Claude · Enter sends · Shift+Enter adds a line · drop files anywhere";
const COMPOSE_PAD = 4;
const ANSWER_TIP = "Your own answer · ⌥⇥ moves to its attachments";
const COMPOSE_TEXT = 14;
const COMPOSE_LINE = "20px";
const SEND_TIPS = { Send: "Send · Enter", Queue: "Queue · Enter", Stop: "Stop · x in the chat" };
const MENU_CONTEXT = "AgentChatCommands";
const MENU_ACTIONS = { up: "agent_chat_menu_up", down: "agent_chat_menu_down", pick: "agent_chat_menu_pick", close: "agent_chat_menu_close" };
const MENU_KEYS = { up: "up", "ctrl-p": "up", down: "down", "ctrl-n": "down", tab: "pick", escape: "close" };
const MENU_BINDINGS = Object.entries(MENU_KEYS).map(([keystroke, act]) => ({ keystroke, action: MENU_ACTIONS[act], context: `${MENU_CONTEXT} > Input` }));

const FOLDERS = ["questions", "permissions"];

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
};

function pendingText({ state, why, missing, paused }) {
  if (state === "starting") return "Waiting for Claude Code to start. It goes out once Claude Code is ready.";
  if (state === "sending") return "Sending…";
  if (state === "queued") return paused ? "Queued. The queue is paused after a stop, so it goes out with your next message." : "Queued. It goes to Claude when the current turn ends.";
  if (state === "sent") return "Sent. Waiting for Claude to take it.";
  if (state === "running") return "Running…";
  if (state === "waiting") return "Waiting for the running ! line to finish.";
  if (state === "withdrawn") return "Withdrawn. Claude did not take this message.";
  const files = missing?.length ? `: ${missing.join(", ")}` : "";
  return `Not sent: ${NOT_SENT[why] ?? why}${files}.`;
}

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

const column = () => v_flex().w_full().max_w(MEASURE).mx_auto().min_w(0);

const shownAs = (card) => (card.unreadable ? `${card.id}?` : card.id);

const CLOSED = {
  lost: (what) => `Another chat pane answered this ${what} first, so Claude did not get your answer.`,
  elsewhere: (what) => `Another chat pane answered Claude's ${what}.`,
  withdrawn: (what) => `Claude withdrew its ${what} before it was answered.`,
  "host-ended": (what) => `Claude's ${what} closed because the host ended.`,
  unknown: (what) => `The host no longer has this ${what} open, so its card closed.`,
};

const asked = (card) => (card?.kind === "permission" ? "permission request" : "question");

const onTerminal = (card) => card.kind === "permission" && !card.request_id;

const freshCard = (card) => (card.kind !== "permission" ? freshState(card) : card.request_id ? freshApproval() : freshPermission());

const cardFolder = (card) => (card.kind === "permission" ? "permissions" : "questions");

const cardDone = (turns, card) => (card.kind === "permission" ? callDone(turns, card.id) : Boolean(settled(turns, card.id)));

const stoppedText = (result) => result.typed
  ? `Stopped typing: ${result.why}. The terminal dialog may hold part of the answer, so finish it there.`
  : `Did not type: ${result.why}. Answer in the terminal.`;

const ABANDONED = 1;
const LATE = { ok: false, typed: true, why: "the typing did not finish in time" };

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

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

function files(cx) {
  return {
    read: (path) => readFile(path, "utf8"),
    tail: async (path, bytes) => {
      const result = await exec("tail", ["-c", `+${bytes + 1}`, path]);
      return result.code === 0 ? result.stdout : null;
    },
    list: (dir) => readdir(dir),
    exists: (path) => exists(path),
    sleep: (ms) => cx.sleep(ms),
    pause: () => cx.sleep(0),
  };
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

async function split(args, cx) {
  const before = panes();
  try {
    run("pane.split", args);
  } catch (error) {
    return { pane: null, why: String(error?.message ?? error) };
  }
  for (let waited = 0; ; waited += SPLIT_STEP_MS) {
    const pane = newChatPane(before, panes());
    if (pane || waited >= SPLIT_MS) return { pane, why: null };
    await cx.sleep(SPLIT_STEP_MS);
  }
}

const untake = (terminal) => setShared(TAKING_KEY, withoutTaking(shared(TAKING_KEY), terminal, Date.now()));

function parkTerminal(terminal) {
  try {
    run("terminal.park", { terminal });
  } catch (error) {
    notify({ title: "Agent chat", body: `Herdr could not put the terminal away: ${String(error?.message ?? error)}. The terminal and the chat both stay open.`, level: "error" });
  }
}

const splitFailed = (why) => notify({ title: "Agent chat", body: why ? `Herdr could not open a chat pane: ${why}` : "Herdr could not open a chat pane.", level: "error" });

async function launch(overlay, target, cx) {
  const space = spaces().find((item) => item.id === target?.space);
  const pane = target?.pane ?? tabPane(panes(), target?.tab);
  if (!space || !pane) {
    notify({ title: "Agent chat", body: "Open a space first, then open Agent chat.", level: "info" });
    closeOverlay(overlay);
    return;
  }
  const { pane: opened, why } = await startBeside({ pane, session: randomUUID(), machine: space.machine ?? null, folder: space.folder ?? null }, cx);
  if (!opened) splitFailed(why);
  closeOverlay(overlay);
}

async function startBeside({ pane, session, machine, folder }, cx) {
  setShared(START_KEY, offerStart(shared(START_KEY), session, { folder }, Date.now()));
  const { pane: opened, why } = await split({ direction: "right", pane, mod: "agent-chat", props: { session, machine } }, cx);
  if (why) setShared(START_KEY, takeStart(shared(START_KEY), session, Date.now()).rest);
  if (opened) setShared(HOSTED_KEY, withHosted(shared(HOSTED_KEY), panes(), opened, session, machine));
  return { pane: opened, why };
}

export default class AgentChat extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.launcher = Boolean(p.overlay);
    if (this.launcher) {
      if (checking()) return;
      if (p.continue) return this.openContinue(p.overlay, p.continue, cx);
      const target = focused();
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        return launch(p.overlay, target, cx);
      });
      return;
    }
    this.terminal = terminalOf(p);
    this.h = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.state = { selected: null, follow: true, shown: WINDOW, open: new Map(), raw: new Set(), leave: false };
    this.feed = null;
    this.sent = sentTexts(this.terminal);
    this.list = [];
    this.seen = -1;
    this.reveal = null;
    this.stick = { pinned: true, y: null };
    this.watches = new Set();
    this.slots = {};
    this.home = home();
    this.bridge = `${appHome()}/agent-chat`;
    this.cards = [];
    this.answers = new Map();
    this.active = null;
    this.zone = "feed";
    this.typing = null;
    this.drawn = new Set();
    this.alerted = new Set();
    this.loading = null;
    this.abandoned = 0;
    this.again = false;
    this.reads = 0;
    this.applied = 0;
    this.dropped = 0;
    this.confirmed = new Map();
    this.input = InputState.new({ placeholder: "Type your own answer" });
    this.input.on("change", (_e, cx) => this.edited(cx));
    this.input.on("submit", (_e, cx) => this.endTyping(cx, true, true));
    this.input.on("blur", (_e, cx) => this.endTyping(cx, false, false));
    const session = sessionOf(p);
    if (session) {
      this.openChat(session, cx);
      return;
    }
    if (UUID.test(p.takeover ?? "")) return this.openTakeover(p.takeover, cx);
    if (!this.terminal) return;
    this.parts = new WeakMap();
    this.views = new WeakMap();
    this.previews = previewsOf();
    this.panel = panelId(Date.now(), Math.random());
    this.beats = `${this.bridge}/panels/${this.terminal}`;
    this.beatPath = `${this.beats}/${this.panel}.json`;
    this.beatText = null;
    this.noting = Promise.resolve();
    this.runningKey = rowsKey([]);
    this.caughtUp = Date.now();
    this.pane = chatPane(panes(), p.pane) ?? ownPane(panes(), this.terminal, shared(PANES_KEY));
    this.latestAt = shared(LATEST_KEY)?.at ?? null;
    this.zoomed = false;
    this.view = FIT;
    this.viewBox = null;
    this.makeComposer(this.terminal, cx);
    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.refreshKept(cx);
      return this.previews.serve(() => cx.notify(), (ms) => cx.sleep(ms));
    });
    cx.spawn(async (cx) => {
      for (;;) {
        if (await nextCommand() === "focus") {
          this.h.focus();
          this.learnPane();
        }
        cx.notify();
      }
    });
    cx.spawn(async (cx) => {
      try { await mkdir(this.bridge, { recursive: true }); } catch {}
      await this.sweep();
      await this.sweepQuestions();
      await this.loadCards(cx);
      await this.locate(cx);
      this.watchBridge(cx);
    });
    cx.timer.every(CLOCK_MS, (cx) => {
      cx.spawn(async (cx) => this.inspect(cx));
      this.clock(cx);
    });
    cx.timer.every(BEAT_MS, (cx) => this.pulse(cx));
    cx.timer.every(REFRESH_MS, (cx) => cx.spawn(async (cx) => this.refreshKept(cx)));
    cx.timer.every(ZOOM_MS, (cx) => this.claimFocus(cx));
    cx.timer.every(SYNC_MS, (cx) => {
      if (window()?.visible === false) return;
      cx.spawn(async (cx) => {
        await this.sweepQuestions();
        this.watchBridge(cx);
        await this.locate(cx);
        const feed = this.feed;
        if (!feed) return;
        if (this.watching !== feed) {
          this.watchFeed(cx, feed);
          await this.sync(cx, null);
          return;
        }
        if (Date.now() - this.caughtUp < CATCH_UP_MS) return;
        this.caughtUp = Date.now();
        await this.sync(cx, null, true);
      });
    });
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
    this.cardFilesFocus = cx.focus_handle();
    this.chipAt = null;
    this.hovered = null;
    this.box = TextareaState.new({ value: saved });
    this.box.set_auto_grow(...COMPOSE_ROWS);
    this.compose = { prev: saved, now: saved, sending: false, stopping: false, note: null, menu: null };
    this.composing = false;
    this.commands = BUILT_IN;
    this.cwd = null;
    this.menu = { query: null, at: 0, shut: null };
    this.box.on("change", (_e, cx) => {
      this.track();
      this.menuChanged(cx);
      cx.notify();
    });
    this.box.on("submit", (e, cx) => {
      const shift = Boolean(e?.shift);
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        this.track();
        this.enter(cx, this.compose.prev, shift);
      });
    });
    this.box.on("focus", (_e, cx) => {
      this.composing = true;
      cx.notify();
    });
    this.box.on("blur", (_e, cx) => {
      this.composing = false;
      cx.notify();
    });
    if (checking()) return;
    try {
      cx.bind_keys(MENU_BINDINGS);
    } catch (error) {
      this.log("keys", { error: String(error?.message ?? error) });
    }
  }

  openChat(session, cx, listed = false) {
    this.chat = { ...session, install: null, starting: false, failure: null, attached: false, end: null, address: null, showHost: false };
    this.hostView = { open: false, run: 0, shown: null, reading: false };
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
    cx.timer.every(CLOCK_MS, (cx) => this.clock(cx));
    cx.spawn(async (cx) => this.previews.serve(() => cx.notify(), (ms) => cx.sleep(ms)));
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      for (;;) {
        if (await nextCommand() === "switch") this.switchAsked(cx);
      }
    });
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const { start, rest } = takeStart(shared(START_KEY), session.id, Date.now());
      if (start) setShared(START_KEY, rest);
      const settingsText = await Promise.resolve().then(() => readTextFile(`${appHome()}/settings.json`)).catch(() => null);
      this.chatChanged({ showHost: showsHost(settingsText) }, cx);
      const ready = await launchChat({
        ...session,
        start,
        listed,
        installer: installerOf(),
        show: (patch) => this.chatChanged(patch, cx),
        io: this.launchIo(cx),
      });
      if (this.closed) return;
      if (ready) return this.attachChat(ready, cx);
      if (this.returnHeld()) this.chatChanged({}, cx);
    });
  }

  openTakeover(token, cx) {
    this.takeover = { entry: null, exiting: false, starting: false, install: null, refused: null, failure: null, reason: null, cwd: null, parking: false, made: false };
    if (checking()) return;
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const restored = tookOver(shared(HOSTED_KEY), panes(), token);
      if (restored) {
        this.takeover = null;
        return this.openChat({ id: restored.id, machine: restored.machine }, cx);
      }
      const until = Date.now() + SWITCH_MS;
      let taken = takeTakeover(shared(TAKEOVER_KEY), token, Date.now());
      while (!taken.entry && !this.closed && Date.now() < until) {
        await cx.sleep(SWITCH_STEP_MS);
        taken = takeTakeover(shared(TAKEOVER_KEY), token, Date.now());
      }
      if (this.closed) return;
      if (!taken.entry) return this.takeoverChanged({ failure: "lost" }, cx);
      setShared(TAKEOVER_KEY, taken.rest);
      const { entry } = taken;
      this.takeoverChanged({ entry }, cx);
      cx.spawn(async (cx) => {
        while (!this.closed && this.takeover?.entry === entry && !this.backOffered()) {
          const kept = retaking(shared(TAKING_KEY), entry.terminal, Date.now());
          if (kept) setShared(TAKING_KEY, kept);
          await cx.sleep(SWITCH_STEP_MS);
        }
      });
      const io = { ...this.launchIo(cx), bridge: this.bridge, terminals: () => terminals(), uuid: () => randomUUID() };
      const outcome = await switchToChat({ entry, installer: installerOf(), io, show: (patch) => this.takeoverChanged(patch, cx) })
        .catch((error) => ({ failure: "error", reason: String(error?.message ?? error) }));
      if (this.closed) return;
      if (!outcome.id) {
        untake(entry.terminal);
        return this.takeoverChanged({ exiting: false, starting: false, ...outcome }, cx);
      }
      setShared(START_KEY, offerStart(shared(START_KEY), outcome.id, outcome.start, Date.now()));
      setShared(HOSTED_KEY, withHosted(shared(HOSTED_KEY), panes(), entry.chat, outcome.id, entry.machine, token));
      this.takeoverChanged({ parking: true, made: outcome.made }, cx);
      this.openChat({ id: outcome.id, machine: entry.machine }, cx, true);
    });
  }

  takeoverChanged(patch, cx) {
    Object.assign(this.takeover, patch);
    try {
      cx.notify();
    } catch {}
  }

  backOffered() {
    const over = this.takeover;
    if (!over?.entry) return false;
    if (over.refused || over.failure) return true;
    const chat = this.chat;
    return Boolean(chat && !chat.attached && (chat.failure || chat.end || chat.install?.state === "failed"));
  }

  backToTerminal() {
    const { chat, pane, terminal } = this.takeover.entry;
    if (panes().find((p) => p.pane === chat)?.zoomed) {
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
    untake(terminal);
    try {
      run("pane.close", { pane: chat });
    } catch (error) {
      notify({ title: "Agent chat", body: `Herdr could not close the chat pane: ${String(error?.message ?? error)}. The terminal is back in its place.`, level: "error" });
    }
  }

  parked() {
    if (!this.takeover?.parking) return;
    const { entry, made } = this.takeover;
    this.takeover = null;
    untake(entry.terminal);
    if (!made) return parkTerminal(entry.terminal);
    closeTerminal(entry, { run: (name, args) => run(name, args), hc: (args) => hc(args) }).then((ended) => ended || parkTerminal(entry.terminal));
  }

  openContinue(overlay, request, cx) {
    this.overlay = overlay;
    this.continuing = { target: null, install: null, refused: null, failure: null, sessions: null, cwd: null, busy: false };
    cx.spawn(async (cx) => {
      await cx.sleep(0);
      const target = continueTarget(request, spaces());
      if (!target) return this.continued({ refused: "target" }, cx);
      this.continued({ target }, cx);
      const io = { ...this.launchIo(cx), bridge: `${appHome()}/agent-chat` };
      const found = await findSession({ target, installer: installerOf(), io, show: (patch) => this.continued(patch, cx), claude: () => claudeState(terminals(), target.terminal, io.hc) })
        .catch((error) => ({ failure: "error", reason: String(error?.message ?? error) }));
      if (this.closed) return;
      const { pick, ...rest } = found;
      this.continued(rest, cx);
      if (pick) await this.continueWith(pick, cx);
    });
  }

  continued(patch, cx) {
    Object.assign(this.continuing, patch);
    try {
      cx.notify();
    } catch {}
  }

  async continueWith(entry, cx) {
    const { target, cwd, busy } = this.continuing;
    if (busy || !target || !cwd) return;
    if (entry.alive) return this.continued({ refused: "alive" }, cx);
    this.continued({ busy: true, refused: null }, cx);
    const claude = await Promise.resolve().then(() => claudeState(terminals(), target.terminal, (args) => hc(args))).catch(() => "unknown");
    if (this.closed) return;
    if (claude !== "gone") return this.continued({ busy: false, refused: claude }, cx);
    setShared(START_KEY, offerStart(shared(START_KEY), entry.id, { folder: cwd, resume: true }, Date.now()));
    const { pane: opened, why } = await split({ direction: "right", pane: target.pane, mod: "agent-chat", props: { session: entry.id, machine: target.machine } }, cx);
    if (why) setShared(START_KEY, takeStart(shared(START_KEY), entry.id, Date.now()).rest);
    if (!opened) splitFailed(why);
    else setShared(HOSTED_KEY, withHosted(shared(HOSTED_KEY), panes(), opened, entry.id, target.machine));
    closeOverlay(this.overlay);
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
      .child(v_flex().id("continue-list").flex_1().min_h(0).overflow_y_scroll().gap(2)
        .children((state.sessions ?? []).map((entry, n) => this.continueRow(t, entry, n, now))))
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

  continueRow(t, entry, n, now) {
    const open = !entry.alive && !this.continuing.busy;
    const line = promptLine(entry.prompt);
    return v_flex().id(`continue-row-${n}`).flex_none().px(8).py(6).rounded(6).gap(2)
      .accessibility_label(line)
      .disabled(!open)
      .when(open, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        cx.spawn(async (cx) => this.continueWith(entry, cx));
      })
      .child(div().truncate().text_color(entry.alive ? t.dim : t.foreground).child(line))
      .child(div().text_size(11).text_color(t.dim).child([agoText(entry.at, now), entry.alive ? "Runs in a chat" : null].filter(Boolean).join(" · ")));
  }

  launchIo(cx) {
    return {
      hc: (args) => hc(args),
      exec: (command, args, options) => exec(command, args, options),
      read: (path) => readTextFile(path),
      watch: (dir) => watchFolder(dir),
      home: () => home(),
      sleep: (ms) => cx.sleep(ms),
      now: () => Date.now(),
    };
  }

  async switchRefuses() {
    const { id, session, machine } = this.chat;
    const busy = this.switching || switchingNow(shared(SWITCHING_KEY), id, Date.now());
    const address = busy ? null : await switchTerminal(terminals(), session ?? id, (args) => hc(args));
    const held = busy ? { failure: "busy" } : address ? { failure: "terminal", address } : null;
    if (held) notify({ title: "Agent chat", body: switchText(held, machine), level: "info" });
    return Boolean(held);
  }

  resume(cx) {
    if (!resumable(this.chat.end) || this.chat.resume?.busy) return;
    const { id, machine, resume: before } = this.chat;
    const show = (patch) => this.chatChanged({ resume: { ...this.chat.resume, ...patch } }, cx);
    show({ busy: true, install: null, failure: null });
    cx.spawn(async (cx) => {
      if (await this.switchRefuses().catch(() => true)) return this.chatChanged({ resume: before }, cx);
      const outcome = await resumeChat({ id, machine, installer: installerOf(), io: this.launchIo(cx), show, keep: (unsent) => this.keepUnsent(unsent) })
        .catch((error) => ({ failure: { error: "hc", reason: String(error?.message ?? error) } }));
      if (this.closed) return;
      if (outcome.failure) return show({ busy: false, failure: outcome.failure });
      this.source?.close();
      this.chatChanged({ end: null, resume: null, attached: false, link: true, put: false, ...(outcome.address ? { address: outcome.address } : {}) }, cx);
      this.attachChat(outcome.ready, cx);
    });
  }

  newChat(cx) {
    const { end, machine, folder, id } = this.chat;
    if (end?.reason !== "session-not-found" || this.chat.fresh || this.newChecking) return;
    this.newChecking = true;
    cx.spawn(async (cx) => {
      const refused = await this.switchRefuses().catch(() => true);
      this.newChecking = false;
      if (!refused && !this.closed) this.startNewChat({ end, machine, folder, id }, cx);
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
    cx.spawn(async (cx) => {
      const { pane: opened, why } = await startBeside({ pane, session, machine, folder }, cx);
      if (!opened) {
        splitFailed(why);
        if (!why) return;
        saveDraft(draftKey(session), "");
        saveFiles(filesKey(session), [], storage());
        return this.chatChanged({ fresh: false }, cx);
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
    });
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
    try {
      cx.notify();
    } catch {}
  }

  attachChat(ready, cx) {
    const { id, machine } = this.chat;
    const held = this.held?.items ?? [];
    const outbox = this.held?.outbox ?? createOutbox();
    this.held = null;
    const tasks = createTasks();
    const feed = { ready: false, version: (this.feed?.version ?? 0) + 1, files: { main: null }, turns: () => [...sink.stream().turns(), ...outbox.turns()], lead: () => ({ ...sink.stream().lead(), ...tasks.lead() }), agents: () => tasks.agents() };
    const changed = (patch = {}) => this.chatChanged(patch, cx);
    const learn = (take) => {
      take(this.known);
      this.commands = this.known.list() ?? (machine ? null : this.disk);
    };
    const starting = createStarting();
    this.starting = starting;
    const requests = createRequests();
    this.requests = requests;
    const controls = createControls();
    this.controls = controls;
    const closeCards = () => {
      requests.end();
      tasks.end();
      controls.end();
      this.picker = null;
      this.confirming = null;
      this.compose = { ...this.compose, stopping: false };
      this.requestCards(cx);
    };
    const base = streamSink(createStream, {
      state: (state) => {
        tasks.state(state);
        if (requests.state(state)) this.requestCards(cx);
        const queued = outbox.state(state);
        const patch = { hostState: state.session_state, model: textOf(state.model), mode: textOf(state.permission_mode), effort: effortOf(state.effort), folder: textOf(state.cwd) ?? this.chat.folder, session: UUID.test(state.session_id ?? "") ? state.session_id : this.chat.session, pid: hostPid(state.pid) ? state.pid : null, ...(machine ? {} : { cwd: state.cwd }) };
        const moved = ["hostState", "model", "mode", "effort", "cwd", "folder", "session", "pid"].some((key) => patch[key] !== this.chat[key]);
        if (feed.ready) return (queued || moved) && changed(patch);
        feed.ready = true;
        changed({ ...patch, attached: true });
        this.parked();
        if (!machine) cx.spawn(async (cx) => this.loadCommands(cx));
      },
      ended: (end) => {
        outbox.end("ended");
        closeCards();
        changed({ end: { kind: "ended", ...end } });
      },
      missing: () => {
        outbox.end("no-host");
        closeCards();
        changed({ end: { kind: "missing" } });
      },
      mismatch: (protocol) => {
        closeCards();
        changed({ end: { kind: "mismatch", protocol } });
      },
      error: (error) => {
        if (error?.reason !== "refused") return;
        closeCards();
        changed({ end: { kind: "refused", reason: error.message || null } });
      },
      request: (line) => this.requestLine(requests.line(line), cx),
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
        this.requestCards(cx);
        learn((known) => known.reset());
        starting.reset();
        changed();
      },
    });
    const sink = {
      ...base,
      line: (line) => {
        base.line(line);
        outbox.line(line);
        tasks.line(line);
        this.requestLine(requests.line(line), cx);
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
    this.source = createSource({
      id,
      machine,
      root: ready.root,
      host: ready.host,
      sink,
      io: {
        read: (path) => readTextFile(path),
        watch: (dir) => watchFolder(dir),
        exec: (command, args, options) => exec(command, args, options),
        sleep: (ms) => cx.sleep(ms),
        now: () => Date.now(),
      },
    });
    cx.spawn(async () => this.source.start());
    if (!held.length) return;
    this.compose = { ...this.compose, note: null };
    cx.spawn(async (cx) => {
      for (const { command } of held) {
        const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(cx), still: () => !this.closed }).catch(() => "send-failed");
        if (!failed || this.closed) continue;
        outbox.fail(command.id, failed);
        this.chatChanged({}, cx);
      }
    });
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

  watchBridge(cx) {
    if (this.bridgeWatched) return;
    this.bridgeWatched = true;
    cx.spawn(async (cx) => {
      await this.watch("bridge", this.bridge, (changed) => bridgeTouched(changed, this.bridge, this.terminal) || this.cardsTouched(changed), async (changed) => {
        if (this.cardsTouched(changed)) await this.loadCards(cx);
        if (bridgeTouched(changed, this.bridge, this.terminal)) await this.locate(cx);
      });
      this.bridgeWatched = false;
    });
  }

  cardsTouched(changed) {
    return FOLDERS.some((folder) => questionsTouched(changed, this.bridge, folder));
  }

  watchFeed(cx, feed) {
    if (this.watching === feed) return;
    this.watching = feed;
    cx.spawn(async (cx) => {
      await this.watch("feed", feed.files.project, (changed) => touches(changed, feed.files), (changed) => this.sync(cx, changed), () => this.feed === feed);
      if (this.watching === feed) this.watching = null;
    });
  }

  arm(slot, dir) {
    const pending = watchFolder(dir);
    pending.catch(() => {});
    this.watches.add(pending);
    this.slots[slot] = pending;
    return pending;
  }

  disarm(slot, pending) {
    this.watches.delete(pending);
    if (this.slots[slot] === pending) delete this.slots[slot];
  }

  async watch(slot, dir, wanted, then, alive = () => true) {
    let pending = this.arm(slot, dir);
    for (;;) {
      let changed;
      try {
        changed = await pending;
      } catch {
        this.disarm(slot, pending);
        return;
      }
      this.disarm(slot, pending);
      if (!alive() || (Array.isArray(changed) && changed.length === 0)) return;
      pending = this.arm(slot, dir);
      if (wanted(changed)) await then(changed);
      if (!alive()) {
        pending.cancel();
        this.disarm(slot, pending);
        return;
      }
    }
  }

  leave() {
    if (this.terminal) run(...toTerminal(panes(), this.terminal, this.pane));
  }

  claimFocus(cx) {
    const zoomed = zoomedIn(panes(), this.pane);
    if (zoomed && !this.zoomed && !this.h.is_focused() && !this.composing && !this.typing) {
      this.h.focus();
      cx.notify();
    }
    this.zoomed = zoomed;
  }

  askedLatest() {
    const at = latestAsk(shared(LATEST_KEY), this.pane);
    if (at === null || at === this.latestAt) return;
    this.latestAt = at;
    this.apply("latest");
  }

  learnPane() {
    const pane = chatPane(panes(), focused()?.pane);
    if (pane) this.pane = pane;
    this.keepPane();
  }

  keepPane() {
    const record = paneRecord(shared(PANES_KEY), panes());
    if (this.pane && this.terminal && !(record[this.terminal] ?? []).includes(this.pane)) setShared(PANES_KEY, remember(record, panes(), this.terminal, this.pane));
  }

  findPane(cx) {
    const before = this.pane;
    if (this.h.is_focused()) this.learnPane();
    const record = paneRecord(shared(PANES_KEY), panes());
    if (!chatPane(panes(), this.pane) || foreign(record, this.terminal, this.pane)) this.pane = ownPane(panes(), this.terminal, record);
    this.keepPane();
    if (this.pane !== before) cx.notify();
  }

  note(reason) {
    if (reason === this.lastNote || (this.closed && reason !== "closed")) return;
    this.lastNote = reason;
    this.log(reason);
  }

  log(reason, extra = {}) {
    if (!this.terminal || checking()) return;
    const dir = `${this.bridge}/notes`;
    const path = `${dir}/${this.terminal}.json`;
    const entry = { ...extra, at: Date.now(), panel: this.panel, reason };
    this.noting = this.noting.then(async () => {
      for (let tries = 0; tries < 2; tries += 1) {
        const text = await readTextFile(path).catch(() => null);
        try {
          await writeTextFile(path, JSON.stringify(noted(text, this.terminal, entry)), text);
          return;
        } catch {
          await mkdir(dir, { recursive: true }).catch(() => {});
        }
      }
    }).catch(() => {});
  }

  pulse(cx) {
    if (this.closed) return;
    if (this.pulsing && Date.now() - this.pulsing.at < STUCK_MS) return;
    if (this.pulsing) this.note("pulse stuck");
    const run = { at: Date.now() };
    this.pulsing = run;
    cx.spawn(async (cx) => {
      try {
        this.findPane(cx);
        const win = window();
        const why = win ? hiddenWhy(panes(), spaces(), this.pane) : "no window";
        if (!why) {
          const loaded = await Promise.race([this.loadCards(cx).then(() => true), cx.sleep(LOAD_MS).then(() => false)]);
          if (!loaded && !this.slow) this.log("cards slow");
          this.slow = !loaded;
          const showing = listed(this.visible(), this.drawn, win);
          this.note(await this.beat(showing) ? "beating" : "write failed");
          this.alert(showing, win);
        } else {
          this.note(why);
          await this.dropBeat();
        }
      } finally {
        if (this.pulsing === run) this.pulsing = null;
      }
    });
  }

  alert(showing, win) {
    for (const id of [...this.alerted]) if (!this.cards.some((card) => card.id === id)) this.alerted.delete(id);
    for (const card of this.cards.filter((c) => showing.includes(c.id) && !this.alerted.has(c.id))) {
      this.alerted.add(card.id);
      const plan = alertFor(card, agents(), win);
      if (plan.sound) playSound("blocked");
      const permission = card.kind === "permission";
      const body = permission ? `${card.tool_name}: ${callText(card)}` : card.questions[0].question;
      if (plan.toast) notify({ title: permission ? "Claude asks for permission" : "Claude is asking", body, level: "warning", action: { name: "pane.focus", args: { pane: this.pane } } });
    }
  }

  async beat(showing) {
    const text = JSON.stringify(beatDoc(this.terminal, showing, Date.now()));
    for (let tries = 0; tries < 2 && !this.closed; tries += 1) {
      try {
        await writeTextFile(this.beatPath, text, this.beatText);
        this.beatText = text;
        if (this.closed) await this.dropBeat(true);
        return true;
      } catch {
        try { await mkdir(this.beats, { recursive: true }); } catch {}
        this.beatText = await readTextFile(this.beatPath).catch(() => null);
      }
    }
    if (this.closed) await this.dropBeat(true);
    return this.closed;
  }

  async dropBeat(always = false) {
    if (this.beatText === null && !always) return;
    this.beatText = null;
    await unlink(this.beatPath).catch(() => {});
  }

  async sweep() {
    let names = [];
    try { names = await readdir(this.beats); } catch {}
    const now = Date.now();
    for (const name of names) {
      if (!name.endsWith(".json") || name === `${this.panel}.json`) continue;
      const beat = await readJson(`${this.beats}/${name}`);
      if (Number.isFinite(beat?.at) && now - beat.at > SWEEP_MS) await unlink(`${this.beats}/${name}`).catch(() => {});
    }
  }

  async sweepQuestions() {
    for (const folder of FOLDERS) await this.sweepFolder(`${this.bridge}/${folder}`);
    await this.sweepCalls();
  }

  async sweepCalls() {
    const root = `${this.bridge}/calls`;
    let dirs = [];
    try { dirs = await readdir(root); } catch {}
    for (const terminal of dirs.filter(plainName)) {
      const dir = `${root}/${terminal}`;
      await this.sweepFolder(dir);
      let left = null;
      try { left = await readdir(dir); } catch {}
      if (Array.isArray(left) && left.length === 0) await rmdir(dir).catch(() => {});
    }
  }

  async sweepFolder(dir) {
    let names = [];
    try { names = await readdir(dir); } catch {}
    const live = terminals();
    const sessions = new Map();
    for (const name of names.filter((n) => typeof n === "string" && n.endsWith(".json"))) {
      const doc = await readJson(`${dir}/${name}`);
      if (!plainName(doc?.terminal)) continue;
      if (!sessions.has(doc.terminal)) sessions.set(doc.terminal, await readJson(`${this.bridge}/sessions/${doc.terminal}.json`));
      if (orphaned(doc, live, sessions.get(doc.terminal))) await unlink(`${dir}/${name}`).catch(() => {});
    }
  }

  loadCards(cx) {
    const now = this.loading;
    if (!now) this.startRead(cx);
    else if (!now.late) this.again = true;
    else if (this.abandoned < ABANDONED) {
      this.abandoned += 1;
      this.startRead(cx);
    } else {
      this.again = true;
      if (!now.held) this.log("cards held");
      now.held = true;
    }
    return within(this.loading.done, READ_MS, (ms) => cx.sleep(ms));
  }

  startRead(cx) {
    const run = { late: false, held: false };
    this.loading = run;
    this.again = false;
    cx.sleep(READ_MS).then(() => { run.late = true; });
    run.done = Promise.resolve().then(async () => {
      try {
        do {
          this.again = false;
          await this.readCards(cx);
        } while (this.again && this.loading === run);
      } catch {} finally {
        if (this.loading === run) this.loading = null;
        else this.abandoned -= 1;
      }
    });
  }

  async readCards(cx) {
    const run = ++this.reads;
    const found = [];
    const turns = this.feed?.turns() ?? [];
    for (const folder of FOLDERS) {
      const dir = `${this.bridge}/${folder}`;
      const read = folder === "permissions" ? readPermission : readQuestion;
      let names = null;
      try { names = await readdir(dir); } catch {}
      const seen = new Set();
      for (const name of (Array.isArray(names) ? names : []).filter((n) => typeof n === "string" && n.endsWith(".json"))) {
        const card = read(await readJson(`${dir}/${name}`), name, this.terminal);
        if (!card) continue;
        seen.add(card.id);
        if (cardDone(turns, card)) {
          this.confirmed.delete(card.id);
          await unlink(`${dir}/${name}`).catch(() => {});
        } else if (!this.confirmed.has(card.id)) found.push(card);
      }
      if (Array.isArray(names)) for (const [id, at] of [...this.confirmed]) if (at === folder && !seen.has(id)) this.confirmed.delete(id);
    }
    found.sort((a, b) => a.asked_at - b.asked_at || (a.id < b.id ? -1 : 1));
    if (run <= this.applied || run <= this.dropped) return;
    this.applied = run;
    this.setCards(found, cx);
  }

  dropCards(gone, cx) {
    this.dropped = this.reads;
    this.setCards(this.cards.filter((card) => !gone(card)), cx);
  }

  setCards(found, cx) {
    if (found.map(shownAs).join(" ") === this.cards.map(shownAs).join(" ")) return;
    const was = new Map(this.cards.map((card) => [card.id, card]));
    const arrived = found.some((card) => !this.answers.has(card.id));
    for (const card of found) if (!this.answers.has(card.id) || Boolean(was.get(card.id)?.unreadable) !== Boolean(card.unreadable)) this.answers.set(card.id, freshCard(card));
    for (const id of [...this.answers.keys()]) if (!found.some((card) => card.id === id)) this.answers.delete(id);
    this.cards = found;
    this.rebuild();
    if (this.typing && !this.answers.has(this.typing.id)) {
      this.typing = null;
      this.input.blur();
      this.h.focus();
    }
    if (!found.some((card) => card.id === this.active)) this.active = found[0]?.id ?? null;
    if (arrived) this.zone = "card";
    if (!found.length) this.zone = "feed";
    cx.notify();
    if (arrived && found.some(onTerminal)) cx.spawn(async (cx) => this.inspect(cx));
  }

  requestCards(cx) {
    const cards = this.requests.cards();
    this.setCards(cards, cx);
    for (const card of cards) {
      const state = this.answers.get(card.id);
      if (state && !state.sending && this.requests.waiting(card.id)) this.answers.set(card.id, { ...state, sending: true, note: null });
    }
  }

  requestLine(events, cx) {
    for (const event of events) {
      const now = this.answers.get(event.request_id);
      const card = this.cards.find((c) => c.id === event.request_id);
      if (event.refused && now) this.answers.set(event.request_id, { ...now, sending: false, note: `The host refused this answer (${event.refused}). Try again, or ${card?.kind === "permission" ? "deny the request" : "cancel the question"}.` });
      else if (CLOSED[event.closed]) this.compose = { ...this.compose, note: CLOSED[event.closed](asked(card)) };
    }
    this.requestCards(cx);
  }

  inboxIo(cx) {
    return {
      write: (path, text) => writeTextFile(path, text, null),
      exec: (name, args, options) => exec(name, args, options),
      sleep: (ms) => cx.sleep(ms),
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
    cx.notify();
    const { id, machine } = this.chat;
    const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(cx), still: () => !this.closed && this.requests.pending(command) }).catch(() => "send-failed");
    if (!failed) return;
    this.requests.failed(command);
    const now = this.answers.get(card.id);
    if (!now?.sending) return;
    this.answers.set(card.id, { ...now, sending: false, note: `Not sent: ${NOT_SENT[failed] ?? failed}.` });
    cx.notify();
  }

  inspect(cx) {
    if (!this.inspecting) this.inspecting = this.inspectNow(cx).catch(() => {}).finally(() => { this.inspecting = null; });
    return this.inspecting;
  }

  async inspectNow(cx) {
    if (!this.cards.some((card) => card.kind === "permission")) return;
    const io = this.dialogIo(cx);
    const got = await call(io, ["get", this.terminal]);
    let text = null;
    let gone = false;
    let shown = false;
    for (const card of this.cards.filter((c) => c.kind === "permission")) {
      let prompt = this.answers.get(card.id)?.prompt;
      if (!prompt && !blockedOn(card, got)) {
        text ??= (await call(io, ["read", this.terminal]))?.text ?? "";
        const found = promptOf(card, got, text);
        if (found.prompt) prompt = { rows: found.prompt.rows, amend: found.prompt.amend };
      }
      const state = this.answers.get(card.id);
      if (!state || state.sending) continue;
      const seen = state.seen || showsNow(card, got);
      if (seen && !state.seen) shown = true;
      const now = { ...state, seen, prompt: state.prompt ?? prompt ?? null };
      const away = awayNow(card, now, got, Date.now()) ? state.away + 1 : 0;
      this.answers.set(card.id, { ...now, away });
      if (away >= AWAY_TICKS) {
        await unlink(`${this.bridge}/permissions/${card.id}.json`).catch(() => {});
        gone = true;
      }
    }
    if (shown) {
      this.zone = "card";
      if (!this.visible().some((card) => card.id === this.active)) this.active = this.visible()[0]?.id ?? null;
    }
    if (gone) await this.loadCards(cx);
    cx.notify();
  }

  visible() {
    return this.cards.filter((card) => !onTerminal(card) || this.answers.get(card.id)?.seen);
  }

  activeCard() {
    const shown = this.visible();
    return shown.find((card) => card.id === this.active) ?? shown[0] ?? null;
  }

  cardAct(id, action, cx, at, how = "key") {
    const card = this.cards.find((c) => c.id === id);
    const state = this.answers.get(id);
    if (!card || !state) return this.cardGone(id, how);
    if (card.kind === "permission") return (card.request_id ? this.approvalAct : this.permissionAct).call(this, card, state, action, cx, at);
    const { state: next, effect } = cardStep(card, at === undefined ? state : { ...state, cursor: at }, action);
    const list = stops(card, state.tab ?? 0, state.stopped);
    if ((action === "choose" || action === "toggle") && list[Math.max(0, Math.min(list.length - 1, at ?? state.cursor))]?.submit) {
      this.log("send press", { card: id, how, outcome: state.sending ? "busy" : effect === "send" ? "sending" : "unanswered" });
    }
    this.answers.set(id, next);
    if (next.files !== state.files) this.hovered = null;
    this.active = id;
    this.zone = effect === "feed" ? "feed" : "card";
    if (effect === "type") this.startTyping(card, stops(card, next.tab, next.stopped)[next.cursor].q);
    if (effect === "send") cx.spawn(async (cx) => (card.request_id ? this.answerRequest(cx, card, false) : this.send(cx, card)));
    if (effect === "cancel") cx.spawn(async (cx) => (card.request_id ? this.answerRequest(cx, card, true) : this.typeFor(cx, card, (io) => typeCancel(io, this.terminal, card))));
    if (effect === "back") this.leave();
  }

  permissionAct(card, state, action, cx, at) {
    const { state: next, effect } = permissionStep(at === undefined ? state : { ...state, cursor: at }, action);
    const stop = permissionStops(next.prompt, next.stopped)[next.cursor];
    this.answers.set(card.id, next);
    this.active = card.id;
    this.zone = effect === "feed" ? "feed" : "card";
    if (effect === "type") this.startTyping(card, stop.amend);
    if (effect === "pick") cx.spawn(async (cx) => this.typeFor(cx, card, (io) => typePermission(io, this.terminal, card, next.prompt, { row: stop.row })));
    if (effect === "back") this.leave();
  }

  approvalAct(card, state, action, cx, at) {
    const { state: next, effect } = approvalStep(card, at === undefined ? state : { ...state, cursor: at }, action);
    this.answers.set(card.id, next);
    this.active = card.id;
    this.zone = effect === "feed" ? "feed" : "card";
    if (effect === "type") this.startTyping(card, "deny");
    else if (effect && effect !== "feed") cx.spawn(async (cx) => this.approve(cx, card, effect));
  }

  cardGone(id, how) {
    this.log("card press", { card: id, how, outcome: "no open card" });
    this.compose = { ...this.compose, note: this.chat ? "That question is no longer open." : "That question is no longer open in this panel. If the terminal still asks it, answer it there." };
  }

  cardClick(id, at, action, cx) {
    this.h.focus();
    this.cardAct(id, action, cx, at, "click");
    cx.notify();
  }

  tabClick(id, tab, cx) {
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
    if (card.kind !== "permission") return typed(card, state, q, this.input.value());
    return card.request_id ? withNote(state, this.input.value()) : { ...state, texts: { ...state.texts, [q]: this.input.value() } };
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
    if (card?.kind === "permission" && card.request_id && this.answers.has(id)) {
      const next = this.noted(card, this.answers.get(id), q);
      this.answers.set(id, advance ? { ...next, cursor: approvalStops(card).findIndex((stop) => stop.choice === "deny") } : next);
    } else if (card?.kind === "permission" && this.answers.has(id)) {
      const next = this.noted(card, this.answers.get(id), q);
      this.answers.set(id, next);
      const row = q === "yes" ? 1 : next.prompt?.rows.length;
      if (advance && next.texts[q].trim() && !next.stopped) cx.spawn(async (cx) => this.typeFor(cx, card, (io) => typePermission(io, this.terminal, card, next.prompt, { row, amend: q, text: next.texts[q] })));
    } else if (card && this.answers.has(id)) {
      const next = typed(card, this.answers.get(id), q, this.input.value());
      this.answers.set(id, advance ? after(card, next, q) : next);
    }
    if (refocus) {
      this.input.blur();
      this.h.focus();
    }
    cx.notify();
  }

  refreshKept(cx) {
    const cards = [...this.answers.values()].flatMap((state) => (state.files ?? []).flat());
    return refreshKept([...this.files, ...cards], { ...this.keeping, sleep: (ms) => cx.sleep(ms) });
  }

  keepDropped(paths, cx, add) {
    if (!(Array.isArray(paths) && paths.some(fleeting))) return add(paths, cx);
    cx.spawn(async (cx) => {
      const kept = await keepFiles(paths, { ...this.keeping, sleep: (ms) => cx.sleep(ms) });
      this.compose = { ...this.compose, note: null };
      if (kept.paths.length) add(kept.paths, cx);
      const note = [this.compose.note, lostNote(kept.lost)].filter(Boolean).join(" ");
      this.compose = { ...this.compose, note: note || null };
      cx.notify();
    });
  }

  dropAnywhere(paths, cx, from = "the drop") {
    this.keepDropped(paths, cx, (list, cx) => this.addPaths(list, cx, from));
  }

  dropOnCard(card, q, paths, cx, from = "the drop") {
    const state = this.answers.get(card.id);
    if (!state) {
      this.compose = { ...this.compose, note: "Nothing added: the question card closed before the drop arrived." };
      cx.notify();
      return;
    }
    const next = state.sending ? null : attachTo(card, state, q, paths);
    if (!next) {
      this.compose = { ...this.compose, note: state.sending ? "Nothing added: the card is typing its answer into the terminal." : `Nothing added: ${from} held no file path on this computer.` };
      cx.notify();
      return;
    }
    this.answers.set(card.id, next);
    this.hovered = null;
    this.active = card.id;
    this.zone = "card";
    cx.notify();
  }

  async send(cx, card) {
    const state = this.answers.get(card.id);
    if (!state) {
      this.cardGone(card.id, "send");
      cx.notify();
      return;
    }
    const note = unsentWhy(card, state);
    if (note) {
      this.log("send result", { card: card.id, outcome: "unanswered" });
      this.answers.set(card.id, { ...state, note });
      cx.notify();
      return;
    }
    await this.typeFor(cx, card, (io) => typeAnswer(io, this.terminal, card, withFiles(card, state)));
  }

  dialogIo(cx) {
    return {
      hc: (args) => hc(args),
      sleep: (ms) => cx.sleep(ms),
      now: () => Date.now(),
      alive: () => !this.closed,
      settled: async (id) => {
        const feed = this.feed;
        if (feed) await feed.sync([feed.files.main], this.feedIo(cx));
        return settled(this.feed?.turns(), id);
      },
      call: async (card) => {
        const feed = this.feed;
        if (feed) await feed.sync([feed.files.main, ...(card.agent_id ? [`${feed.files.subagents}/agent-${card.agent_id}.jsonl`] : [])], this.feedIo(cx));
        return callItem(this.feed?.turns(), card.id);
      },
    };
  }

  async typeFor(cx, card, act) {
    const result = await this.typeRun(cx, card, act);
    const now = this.answers.get(card.id);
    const closed = result && !result.ok ? `closed: ${result.why}` : "sent";
    this.log("send result", { card: card.id, outcome: !now ? closed : now.stopped ? `stopped: ${now.stopped.why}` : now.sending ? "still typing" : "not typed" });
  }

  async typeRun(cx, card, act) {
    const state = this.answers.get(card.id);
    if (!state || state.sending || state.stopped) return;
    this.answers.set(card.id, { ...state, sending: true });
    cx.notify();
    const sleep = (ms) => cx.sleep(ms);
    const run = { live: true };
    const io = { ...this.dialogIo(cx), alive: () => run.live && !this.closed && this.cards.some((c) => c.id === card.id) };
    let result = await within(act(io).catch(() => ({ ok: false, typed: true, why: "the typing failed" })), TYPE_MS, sleep, LATE);
    run.live = false;
    if (!result.ok && result.why === "the panel closed" && !this.closed && !this.cards.some((c) => c.id === card.id)) result = { ...result, why: "the card closed" };
    if (result.ok) {
      this.confirmed.set(card.id, cardFolder(card));
      await within(unlink(`${this.bridge}/${cardFolder(card)}/${card.id}.json`).catch(() => {}), READ_MS, sleep);
      this.dropCards((c) => c.id === card.id, cx);
      await this.loadCards(cx);
      return result;
    }
    const now = this.answers.get(card.id);
    if (now) {
      const left = card.kind === "permission" ? permissionStops(now.prompt, true) : stops(card, now.tab ?? 0, true);
      this.answers.set(card.id, { ...now, sending: false, stopped: result, cursor: Math.min(now.cursor, left.length - 1) });
    }
    cx.notify();
    return result;
  }

  track() {
    const now = this.box.value();
    if (now === this.compose.now) return;
    if (this.menu.fill && this.menu.fill.text !== now) this.endFill();
    this.compose = { ...this.compose, prev: this.compose.now, now, note: null, menu: null };
    saveDraft(this.draft, now);
  }

  endFill() {
    const { text } = this.menu.fill;
    const at = matching(this.commands, menuQuery(text)).findIndex((entry) => `/${entry.name}` === text);
    this.menu = { ...this.menu, at: Math.max(0, at), fill: null };
  }

  setDraft(text) {
    this.box.set_value(text);
    this.compose = { ...this.compose, prev: text, now: text };
    this.menu = { ...this.menu, query: menuQuery(text), at: 0, fill: null };
    saveDraft(this.draft, text);
  }

  showDraft(text) {
    this.box.set_value(text);
    this.box.set_selected_range({ start: text.length, end: text.length });
    this.compose = { ...this.compose, prev: text, now: text };
    saveDraft(this.draft, text);
  }

  enter(cx, prev, shift) {
    const plan = afterEnter(prev, this.box.value(), this.box.selected_range(), shift);
    if (plan.act === "newline") this.newline(cx);
    this.compose = { ...this.compose, prev: this.compose.now };
    if (plan.act !== "send") return;
    const pick = this.menuPick(plan.text);
    if (pick) return this.pickCommand(pick, cx);
    if (plan.text !== this.box.value()) this.setDraft(plan.text);
    this.sendNow(cx);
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
    if (query !== null && was === null && (!this.chat || this.provisional())) cx.spawn(async (cx) => this.loadCommands(cx));
  }

  terminalOnly(text) {
    return unsupportedOf(text, this.commands ?? (this.chat ? STARTING_LIST : null));
  }

  menuLoading(text = this.box.value()) {
    const typed = this.menuTyped(text);
    return Boolean(this.chat?.machine) && !Array.isArray(this.commands) && menuQuery(typed) !== null && this.menu.shut !== typed;
  }

  startingState() {
    return this.chat?.attached && this.feed?.ready && !this.chat.end ? (this.starting?.state() ?? null) : null;
  }

  provisional() {
    return Boolean(this.chat) && !this.chat.machine && !this.known.list();
  }

  loadCommands(cx) {
    return (this.diskRead = this.readDisk(cx));
  }

  async readDisk(cx) {
    const io = {
      list: (dir) => readdir(dir).then((names) => names.filter((name) => typeof name === "string" && !name.startsWith(".")), () => []),
      read: (path) => readTextFile(path).catch(() => null),
    };
    const list = await readCommands(io, this.home, this.chat ? this.chat.cwd ?? null : this.cwd).catch(() => null);
    if (!list || this.closed || (this.chat && !this.provisional())) return;
    if (this.chat) this.disk = provisionalList(list);
    this.commands = this.chat ? this.disk : list;
    cx.notify();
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
    if (!items.length && !(act === "close" && this.menuLoading())) return cx.propagate();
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

  newline(cx) {
    this.box.replace("\n");
    this.track();
    this.compose = { ...this.compose, prev: this.compose.now };
    cx.notify();
  }

  setFiles(list) {
    this.files = list;
    this.hovered = null;
    saveFiles(this.filesAt, list, storage());
  }

  sendChat(cx, read = false) {
    if (!read && !this.chat.machine && !this.commands && this.diskRead) {
      const disk = this.diskRead;
      cx.spawn(async (cx) => {
        await disk.catch(() => null);
        this.sendChat(cx, true);
      });
      return;
    }
    const written = this.box.value();
    const files = this.files;
    const outbox = this.outbox;
    if (!withPaths(written, files).trim()) return;
    if (endsSession(written)) return this.stopSession(cx);
    const command = commandOf(written, files, { id: randomUUID(), from: this.from, at: Date.now() });
    const terminal = this.terminalOnly(written);
    const held = !outbox && !this.chat.end && !this.chat.failure && this.chat.install?.state !== "failed" ? (this.held ??= { outbox: createOutbox(), items: [] }) : null;
    const queue = outbox ?? held?.outbox;
    const refused = this.chat.end ? "ended" : queue ? queue.check(command) : "detached";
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
    cx.spawn(async (cx) => {
      const failed = await deliver({
        command,
        session: id,
        machine,
        ...this.hosted,
        io: this.inboxIo(cx),
        still: () => !this.closed,
      }).catch(() => "send-failed");
      if (!failed || this.closed) return;
      outbox.fail(command.id, failed);
      this.chatChanged({}, cx);
    });
  }

  stopSession(cx) {
    const refused = this.chat.end ? "ended" : this.outbox ? null : "detached";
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
    cx.spawn(async (cx) => {
      const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(cx), still: () => !this.closed && !this.chat.end }).catch(() => "send-failed");
      if (!failed || this.closed || this.chat.end) return;
      this.compose = { ...this.compose, note: `Not stopped: ${NOT_SENT[failed] ?? failed}.` };
      cx.notify();
    });
  }

  switchAsked(cx) {
    if (this.closed) return;
    const now = Date.now();
    const own = chatPane(panes(), props()?.pane) ?? hostedPane(shared(HOSTED_KEY), panes(), this.chat.id);
    const { pane, rest } = takeSwitch(shared(SWITCH_KEY), own, this.chat.id, now);
    if (!pane) return;
    setShared(SWITCH_KEY, rest);
    const { id, machine } = this.chat;
    if (this.switching || switchingNow(shared(SWITCHING_KEY), id, now)) {
      notify({ title: "Agent chat", body: switchText({ failure: "busy" }, machine), level: "info" });
      return;
    }
    setShared(SWITCHING_KEY, withSwitching(shared(SWITCHING_KEY), id, now));
    this.switching = true;
    cx.notify();
    const chat = {
      end: () => this.chat.end,
      host: () => (this.outbox ? this.hosted?.host ?? null : null),
      folder: () => this.chat.folder ?? null,
      pid: () => this.chat.pid ?? null,
      stop: async () => {
        const command = controlCommand("stop", undefined, { id: randomUUID(), from: this.from, at: Date.now() });
        return deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(cx), still: () => !this.closed && !this.chat.end }).catch(() => "send-failed");
      },
    };
    const io = { ...this.launchIo(cx), panes: () => panes(), spaces: () => spaces(), terminals: () => terminals(), run: (name, args) => run(name, args) };
    cx.spawn(async (cx) => {
      const outcome = await switchToTerminal({ id: this.chat.session ?? id, machine, pane, chat, io }).catch((error) => ({ failure: "error", reason: String(error?.message ?? error) }));
      this.switching = false;
      if (!this.closed) cx.notify();
      setShared(SWITCHING_KEY, withoutSwitching(shared(SWITCHING_KEY), id, Date.now()));
      if (outcome.failure && !this.closed) notify({ title: "Agent chat", body: switchText(outcome, machine), level: "error" });
    });
  }

  sendNow(cx) {
    if (this.chat) return this.sendChat(cx);
    const written = this.box.value();
    const files = this.files;
    const text = withPaths(written, files);
    if (this.compose.sending || this.compose.stopping || !text.trim()) return;
    this.compose = { ...this.compose, sending: true, note: null, menu: null };
    cx.notify();
    const menu = menuOf(text, this.commands);
    cx.spawn(async (cx) => {
      this.sent.add(text, files);
      const why = await this.deliver(sendArgs(this.terminal, text), undefined, isCommand(text) ? ranWhy : sentWhy).catch(() => "the send failed, so check the terminal before you send again");
      this.compose = { ...this.compose, sending: false, note: why ? `Not sent: ${why}. Your text stays in the box.` : null, menu: why ? null : menu };
      if (!why) {
        const left = this.box.value();
        this.setFiles(this.files.filter((path) => !files.includes(path)));
        if (left.startsWith(written)) this.setDraft(left.slice(written.length));
        else this.compose = { ...this.compose, note: "Sent. The box still holds the sent text and your edit." };
        this.apply("latest");
      }
      cx.notify();
    });
  }

  async deliver(args, still = () => true, why = sentWhy) {
    const shown = this.visible();
    const early = earlyWhy(claudeIn(terminals(), this.terminal), shown.length, shown[0]?.kind === "permission");
    if (early) return early;
    const busy = statusWhy(await hc(["get", "--json", this.terminal]).catch(() => null));
    if (busy) return busy;
    if (!still()) return "Claude took the queued messages already";
    return why(await hc(args).catch(() => null));
  }

  clearDraft(cx) {
    if (this.compose.sending) return;
    this.setDraft("");
    this.setFiles([]);
    this.compose = { ...this.compose, note: null };
    cx.notify();
  }

  working() {
    if (this.chat) return this.chat.hostState === "running" || this.chat.hostState === "requires_action";
    return this.agentStatus() === "working";
  }

  agentStatus() {
    const list = agents();
    return (Array.isArray(list) ? list : []).find((agent) => agent?.address === this.terminal)?.status;
  }

  stopTurn(cx) {
    if (this.compose.sending || this.compose.stopping) return;
    if (this.chat) return this.stopChat(cx);
    this.compose = { ...this.compose, stopping: true, note: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await this.interrupt().catch(() => "the stop failed, so check the terminal");
      this.compose = { ...this.compose, stopping: false, note: why ? `Not stopped: ${why}.` : null };
      cx.notify();
    });
  }

  stopChat(cx) {
    if (!this.working() || withPaths(this.box.value(), this.files).trim()) return;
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
    const refused = this.chat.end ? "ended" : controls ? null : "detached";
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
    cx.spawn(async (cx) => {
      const failed = await deliver({ command, session: id, machine, ...this.hosted, io: this.inboxIo(cx), still: () => !this.closed && controls.pending(command) }).catch(() => "send-failed");
      if (!failed || this.closed || !controls.pending(command)) return;
      controls.failed(command);
      this.controlLine({ cmd, refused: failed, message: null });
      cx.notify();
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
    if (key === "model") return this.models.map((entry) => ({ value: entry.value, label: entry.label, on: entry.value === shown.model?.value }));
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

  async interrupt() {
    const early = () => {
      const shown = this.visible();
      return earlyWhy(claudeIn(terminals(), this.terminal), shown.length, shown[0]?.kind === "permission");
    };
    const before = early();
    if (before) return before;
    const why = stopWhy(await hc(["get", "--json", this.terminal]).catch(() => null));
    if (why) return why;
    const after = early();
    if (after) return after;
    return stoppedWhy(await hc(stopArgs(this.terminal)).catch(() => null));
  }

  hasQueued() {
    return this.list.some((row) => row.item.queued === true);
  }

  sendQueued(cx) {
    if (this.compose.sending) return;
    this.compose = { ...this.compose, sending: true, note: null };
    cx.notify();
    cx.spawn(async (cx) => {
      const why = await this.deliver(sendNowArgs(this.terminal), () => this.hasQueued()).catch(() => "the send failed, so check the terminal");
      this.compose = { ...this.compose, sending: false, note: why ? `Not sent now: ${why}.${this.hasQueued() ? " The message stays queued." : ""}` : null };
      cx.notify();
    });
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
    cx.spawn(async (cx) => {
      let paths;
      try {
        paths = await pickFiles({ prompt: "Add", multiple: true });
      } catch {
        this.compose = { ...this.compose, note: "Nothing added: the file picker failed." };
        cx.notify();
        return;
      }
      if (paths) this.dropAnywhere(paths, cx, "the picked files");
    });
  }

  async locate(cx) {
    if (this.locating) return;
    this.locating = true;
    try {
      await this.switchTo(cx);
    } finally {
      this.locating = false;
    }
  }

  async switchTo(cx) {
    const records = await Promise.all(["sessions", "messages"].map((dir) => readJson(`${this.bridge}/${dir}/${this.terminal}.json`)));
    const found = pickSession(records, this.terminal, this.home);
    this.cwd = found?.cwd ?? null;
    if ((found?.path ?? null) === (this.feed?.files.main ?? null)) {
      if (this.feed) await this.sync(cx, [this.feed.files.main]);
      return;
    }
    this.slots.feed?.cancel();
    const feed = found ? createFeed(found.path, () => createReader({ sent: (text) => this.sent.has(text), attached: (text) => this.sent.files(text) })) : null;
    this.feed = feed;
    if (this.runningKey !== rowsKey([])) this.runningKey = null;
    if (this.viewer) this.closeViewer();
    this.list = [];
    this.seen = -1;
    this.state = { selected: null, follow: true, shown: WINDOW, open: new Map(), raw: new Set(), leave: false };
    this.reveal = null;
    this.stick = { pinned: true, y: null };
    cx.notify();
    if (!feed) return;
    this.watchFeed(cx, feed);
    await this.sync(cx, null);
  }

  feedIo(cx) {
    return { ...files(cx), failed: (file, error) => this.log("feed read failed", { terminal: this.terminal, file, error: String(error?.message ?? error) }) };
  }

  async sync(cx, changed, pending = false) {
    const feed = this.feed;
    if (!feed) return;
    await (pending ? feed.catchUp(this.feedIo(cx)) : feed.sync(changed, this.feedIo(cx)));
    if (this.feed !== feed || feed.version === this.seen) return;
    this.observe();
    this.refresh();
    const turns = feed.turns();
    if (this.cards.some((card) => cardDone(turns, card))) {
      this.dropCards((card) => cardDone(turns, card), cx);
      await this.loadCards(cx);
    }
    if (this.stick.pinned && this.state.follow && this.list.length) this.state = { ...this.state, selected: this.list[this.list.length - 1].key };
    cx.notify();
    if (this.stick.pinned) this.recheck(cx);
  }

  clock(cx) {
    if (window()?.visible === false) return;
    this.observe();
    const heal = this.stick.pinned && this.list.length && !atEnd(this.scroll);
    if (this.crew().length || heal) cx.notify();
    if (heal) this.recheck(cx);
  }

  recheck(cx) {
    cx.spawn(async (cx) => {
      await cx.sleep(SETTLE_MS);
      this.observe();
    });
  }

  refresh() {
    this.seen = this.feed?.version ?? -1;
    this.rebuild();
  }

  rebuild() {
    const start = windowStart(this.list.length, this.state.shown);
    const status = this.agentStatus();
    const idle = !claudeIn(terminals(), this.terminal) || status === "idle" || status === "done";
    const turns = (this.feed?.turns() ?? []).filter((turn) => !(idle && turn.prompt?.queued));
    this.list = withoutCards(rows(turns, this.state.open), this.cards);
    const stay = (key) => (key === null || indexOf(this.list, key) !== -1 ? key : this.list.find((row) => row.item.was === key)?.key ?? key);
    this.state = { ...this.state, selected: stay(this.state.selected) };
    this.reveal = this.reveal === null ? null : stay(this.reveal);
    if (!this.stick.pinned) this.state = { ...this.state, shown: Math.max(this.state.shown, this.list.length - start) };
  }

  observe() {
    const was = this.stick.pinned;
    this.stick = follow(this.stick, this.scroll);
    if (this.stick.pinned && !was) this.state = { ...this.state, shown: WINDOW };
  }

  wheel(event) {
    if (event?.delta?.y > 0) this.stick = { ...this.stick, pinned: false };
    else this.observe();
  }

  apply(action) {
    const before = this.state.open;
    this.state = step(this.state, action, this.list);
    if (this.state.leave) {
      this.state = { ...this.state, leave: false };
      this.leave();
      return;
    }
    if (this.state.follow) {
      this.stick = { ...this.stick, pinned: true };
      this.state = { ...this.state, shown: WINDOW };
    }
    if (this.state.open !== before) this.rebuild();
    this.reveal = this.state.follow ? null : this.state.selected;
  }

  key(event, cx) {
    this.learnPane();
    if (this.viewer) {
      cx.stop_propagation();
      const action = viewerKey(event);
      if (action?.close) this.closeViewer(cx);
      else if (action?.zoom) this.zoomViewer(cx);
      else if (action) this.panViewer(action.dx, action.dy, cx);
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
    if (event?.key === "s" && !Object.values(event.modifiers ?? {}).some(Boolean) && this.selectedRow()?.item.queued) {
      cx.stop_propagation();
      this.sendQueued(cx);
      return;
    }
    const action = keyAction(event);
    if (!action || (action === "answer" && !card) || ((action === "compose" || action === "stop") && !this.box)) return;
    cx.stop_propagation();
    if (action === "answer") this.zone = "card";
    else if (action === "compose") this.box.focus();
    else if (action === "stop") this.stopTurn(cx);
    else this.apply(action);
    cx.notify();
  }

  selectedRow() {
    const at = indexOf(this.list, this.state.selected);
    return this.list[at === -1 ? this.list.length - 1 : at];
  }

  click(key, cx) {
    this.h.focus();
    this.zone = "feed";
    this.state = { ...this.state, selected: key };
    this.apply("toggle");
    cx.notify();
  }

  toggleHost(cx) {
    const view = this.hostView;
    view.open = !view.open;
    view.run += 1;
    view.shown = null;
    if (view.open && !view.reading) {
      const run = view.run;
      cx.spawn(async (cx) => this.followHost(run, cx));
    }
    cx.notify();
  }

  async followHost(run, cx) {
    const view = this.hostView;
    while (view.run === run && view.open && !this.closed) {
      view.reading = true;
      const shown = await readHost({ id: this.chat.id, address: this.chat.address, hc: (args) => hc(args) });
      view.reading = false;
      if (!view.open || this.closed) return;
      if (view.run !== run) {
        run = view.run;
        continue;
      }
      this.chat.address = shown.address;
      view.shown = shown;
      cx.notify();
      await cx.sleep(HOST_MS);
    }
  }

  hostPanel(t) {
    const { open, shown } = this.hostView;
    const note = !shown ? "Reading the host terminal…" : shown.failed ? "Herdr could not read the host terminal." : shown.address ? null : "No host terminal for this session yet.";
    return v_flex().id("chat-host").flex_none().border_b(1).border_color(t.border).text_size(12)
      .child(div().id("chat-host-toggle").px(12).py(4).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => this.toggleHost(cx))
        .child(open ? "▾ Host terminal" : "▸ Host terminal"))
      .when(open, (el) => el.child(div().id("chat-host-output").max_h(HOST_HEIGHT).overflow_y_scroll().px(12).pb(6).text_color(t.muted)
        .when(Boolean(note), (out) => out.child(note))
        .when(!note, (out) => out.font_family("monospace").whitespace_normal().child(say(shown.text)))));
  }

  async close() {
    this.closed = true;
    if (this.hostView) this.hostView.run += 1;
    this.source?.close();
    if (this.beatPath) this.note("closed");
    for (const pending of this.watches ?? []) pending.cancel();
    this.feed = null;
    if (this.beatPath) await this.dropBeat(true);
  }

  body(t) {
    if (this.takeover && !this.chat) return this.empty(t, takeoverText(this.takeover, this.takeover.entry?.machine ?? null));
    const note = this.chat ? chatText(this.chat) : null;
    if (note) return this.empty(t, note);
    if (!this.chat && !this.terminal) return this.empty(t, "Open Agent chat from the command palette.");
    if (!this.chat && !claudeIn(terminals(), this.terminal)) return this.empty(t, "No Claude Code session in this terminal.");
    if (!this.feed) return this.empty(t, "Waiting for this terminal's Claude Code session. It shows here once the session starts with the agent-chat plugin on.");
    if (!this.feed.ready) return this.empty(t, "Waiting for the session's first message.");
    if (!this.list.length) return this.empty(t, startingText(this.startingState()) ?? "No messages yet.");
    const start = windowStart(this.list.length, this.state.shown);
    const shown = this.list.slice(start);
    const earlier = start > 0;
    const selected = indexOf(this.list, this.state.selected);
    const at = this.reveal !== null ? indexOf(this.list, this.reveal) - start + (earlier ? 1 : 0) : this.stick.pinned ? shown.length + (earlier ? 1 : 0) : -1;
    if (at >= 0) this.scroll.scroll_to_item(at);
    this.reveal = null;
    return v_flex().id("chat-wheel").relative().flex_1().min_h(0).on_scroll_wheel((e) => this.wheel(e)).child(v_flex().id("chat-rows").absolute().inset_0().px(12).pt(8).overflow_y_scroll().track_scroll(this.scroll)
      .when(earlier, (el) => el.child(div().id("chat-earlier").py(6).text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          this.stick = { ...this.stick, pinned: false };
          this.state = { ...this.state, shown: this.state.shown + WINDOW, follow: false };
          cx.notify();
        })
        .child(`Show ${Math.min(WINDOW, start)} earlier`)))
      .children(this.rowsOf(t, shown, start, selected))
      .child(div().id("chat-end").h(12)))
      .child(Scrollbar.vertical("chat-rows").absolute().inset_0());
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
        .child("×")))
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
    const newest = latest(this.list);
    return shown.map((row, at) => this.row(t, row, start + at === selected, { left: slots[at] }, newest));
  }

  partsOf(item) {
    const cached = this.parts.get(item);
    if (cached && cached.text === item.detail) return cached.parts;
    const parts = pieces(item.detail, this.home, item.cwd);
    this.parts.set(item, { text: item.detail, parts });
    return parts;
  }

  viewOf(item, raw) {
    const cached = this.views.get(item);
    if (cached?.raw === raw && cached.result === item.result && cached.status === item.status && cached.detail === item.detail) return cached.blocks;
    const blocks = detailView(item, raw);
    this.views.set(item, { raw, result: item.result, status: item.status, detail: item.detail, blocks });
    return blocks;
  }

  previewCount(row) {
    const { item } = row;
    const images = imagesOf(item).length;
    if (folded(item)) return row.open ? images : 0;
    if (item.kind === "question" || item.kind === "error") return 0;
    return images + this.partsOf(item).filter((part) => part.path).length;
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

  startingLine(t, state) {
    return h_flex().id("chat-starting").flex_none().gap(6).items_center().px(12).py(4).border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
      .child(div().flex_none().frames(SPINNER, 90))
      .child(div().min_w(0).whitespace_normal().child(startingText(state)));
  }

  empty(t, text) {
    return v_flex().id("chat-empty").flex_1().items_center().justify_center().px(24)
      .child(div().text_size(13).text_color(t.dim).text_center().child(text));
  }

  row(t, row, selected, slots = { left: 0 }, newest = new Set()) {
    const { item, key } = row;
    const focus = selected && this.h.is_focused();
    const base = div().id(`row-${key}`).w_full().max_w(MEASURE).mx_auto().min_w(0).pl(row.depth * 16).rounded(6).border_l(2)
      .border_color(selected ? (focus ? t.accent : t.border) : "#00000000")
      .on_click((_e, cx) => this.click(key, cx));
    if (folded(item)) return base.child(this.foldedRow(t, row, focus, slots));
    if (item.kind === "prompt") return base.mt(14).mb(6).child(v_flex().gap(8).px(12).py(8).rounded(10).bg(t.selection)
      .children(item.detail ? this.markdown(t, key, item, slots) : [])
      .when(imagesOf(item).length > 0, (el) => el.child(this.thumbs(t, key, imagesOf(item), slots)))
      .when(fileChips(item).length > 0, (el) => el.child(h_flex().flex_wrap().gap(6).children(fileChips(item).map((path, at) => this.sentFile(t, `sent-file-${key}-${at}`, path)))))
      .when(ranWith(item), (el) => el.child(this.ranOutput(t, row)))
      .when(item.queued === true, (el) => el.child(this.queuedLine(t, key)))
      .when(Boolean(item.pending), (el) => el.child(this.pendingLine(t, key, item.pending))));
    if (item.kind === "question") return base.my(6).child(this.question(t, row));
    const bubble = row.depth > 0 ? v_flex().gap(8).px(10) : v_flex().gap(8).px(12).py(8).rounded(10).bg(newest.has(key) ? t.raised : t.surface);
    if (item.kind === "error") return base.my(4).child(bubble.child(div().text_size(13).text_color(t.blocked).whitespace_normal().child(say(item.detail))));
    return base.my(4).child(bubble.children(this.markdown(t, key, item, slots)));
  }

  ranOutput(t, row) {
    const shown = outputView(row.item, row.all);
    if (!shown.blocks.length) return div().id(`output-${row.key}`).text_size(12).text_color(t.dim).child("No output");
    return v_flex().id(`output-${row.key}`).px(10).py(8).gap(8).rounded(6).bg(t.surface).text_size(12).text_color(t.muted)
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

  sentFile(t, id, path) {
    return div().id(id).flex_none().h(CHIP).rounded(6).overflow_hidden().border_1().border_color(t.border).bg(t.surface).tooltip(path)
      .child(h_flex().h_full().px(8).gap(6).items_center()
        .child(svg(FILE_ICON).flex_none().size(16))
        .child(div().min_w(0).max_w(CHIP_NAME_WIDTH).truncate().text_size(12).text_color(t.foreground).child(fileName(path))));
  }

  queuedLine(t, key) {
    return h_flex().id(`queued-line-${key}`).gap(8).items_center().flex_wrap().text_size(12)
      .child(div().flex_none().text_color(t.dim).child("Queued"))
      .child(div().id(`send-now-${key}`).flex_none().text_color(t.accent).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.state = { ...this.state, selected: key };
          this.sendQueued(cx);
        })
        .child("Send now (s)"))
      .child(div().min_w(0).text_color(t.dim).whitespace_normal().child("Sends every queued message, not only this one. A tool running in the foreground moves to the background."));
  }

  pendingLine(t, key, pending) {
    const marked = pending.state === "refused" || pending.state === "withdrawn";
    const waiting = pending.state === "sending" && Boolean(this.startingState());
    return div().id(waiting ? `pending-start-${key}` : `pending-line-${key}`).text_size(12).text_color(marked ? t.blocked : t.dim).whitespace_normal().child(pendingText(waiting ? { ...pending, state: "starting" } : pending));
  }

  markdown(t, key, item, slots) {
    return this.partsOf(item).map((part, at) => {
      const id = at ? `md-${key}#${at}` : `md-${key}`;
      const text = () => TextView.markdown(id, inert(part.path ? part.line : part.text)).raw_html(false).on_link_click(() => {})
        .text_size(14).w_full().min_w(0).scrollable(false).selectable(true);
      return (part.path ? this.thumb(t, `img-${key}#${at}`, part.path, slots) : null) ?? text();
    });
  }

  foldedRow(t, row, focus, slots = { left: 0 }) {
    const { item } = row;
    const status = statusText(item);
    const icon = iconOf(item);
    const line = h_flex().h(24).px(8).gap(6).items_center().text_size(12).text_color(focus ? t.foreground : t.dim).hover((s) => s.text_color(t.foreground))
      .child(div().flex_none().w(10).child(row.open ? "▾" : "▸"))
      .when(item.status === "running", (el) => el.child(div().flex_none().text_color(t.working).frames(SPINNER, 90)))
      .when(Boolean(icon), (el) => el.child(svg(icon).flex_none().size(12)))
      .child(div().flex_1().min_w(0).truncate().child(say(item.summary)))
      .when(Boolean(status) && item.status !== "running", (el) => el.child(div().flex_none().text_color(item.status === "error" ? t.blocked : t.dim).child(status)));
    if (!row.open) return line;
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

  detailBlock(t, id, block) {
    if (block.pairs) {
      return v_flex().id(`pairs-${id}`).gap(2).children(block.pairs.map(([name, value], n) => h_flex().id(`pair-${id}-${n}`).gap(8).items_start()
        .child(div().flex_none().w(96).truncate().text_color(t.dim).child(say(name)))
        .child(div().flex_1().min_w(0).text_color(t.foreground).whitespace_normal().child(say(value)))));
    }
    const body = block.json || block.markdown
      ? TextView.markdown(`detail-md-${id}`, inert(block.json ? codeFence(block.text, "json") : block.text)).raw_html(false).on_link_click(() => {})
        .text_size(12).w_full().min_w(0).scrollable(false).selectable(true)
      : div().font_family("monospace").whitespace_normal().child(say(block.text));
    return v_flex().gap(2)
      .when(Boolean(say(block.label)), (el) => el.child(div().text_size(11).text_color(t.dim).child(say(block.label))))
      .child(body);
  }

  question(t, row) {
    const { item } = row;
    const outcome = outcomeOf(item);
    const asking = item.status === "open";
    const full = row.open || asking;
    return v_flex().px(12).py(8).gap(6).rounded(10).border_1().border_color(t.border)
      .child(h_flex().gap(6).text_size(11).text_color(t.dim)
        .when(!asking, (el) => el.child(div().flex_none().w(10).child(row.open ? "▾" : "▸")))
        .child(div().flex_1().min_w(0).child(outcome.label)))
      .children((Array.isArray(item.questions) ? item.questions : []).flatMap((q, at) => (q && typeof q === "object" ? [(full ? this.askedFull : this.askedLine).call(this, t, item, q, at, replyOf(item, at), outcome.none)] : [])))
      .when(full && Boolean(outcome.why), (el) => el.child(div().text_size(12).text_color(t.muted).whitespace_normal().child(outcome.why)));
  }

  askedLine(t, item, q, at, reply, none) {
    return h_flex().id(`q-${item.id}-${at}`).gap(8).items_start().text_size(13)
      .child(div().flex_none().w(96).truncate().text_size(12).text_color(t.dim).child(say(q.header) || `Question ${at + 1}`))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .when(!reply && Boolean(none), (el) => el.child(div().text_color(t.dim).child(none)))
        .when(Boolean(reply?.picks.length), (el) => el.child(div().text_color(t.accent).whitespace_normal().child(reply.picks.join(" · "))))
        .when(Boolean(reply?.own), (el) => el.child(div().truncate().text_color(t.foreground).child(`“${reply.own.split("\n")[0]}”`)))
        .when(Boolean(reply?.files.length), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(`Attached: ${reply.files.map(fileName).join(", ")}`)))
        .when(Boolean(reply?.note), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(`Note: ${reply.note.split("\n")[0]}`))));
  }

  askedFull(t, item, q, at, reply, none) {
    const picked = new Set(reply?.picks ?? []);
    return v_flex().id(`q-${item.id}-${at}`).gap(4)
      .when(Boolean(say(q.header)), (el) => el.child(div().text_size(11).text_color(t.accent).child(say(q.header))))
      .child(div().text_size(14).text_color(t.foreground).whitespace_normal().child(say(q.question)))
      .children((Array.isArray(q.options) ? q.options : []).map((o, n) => h_flex().id(`q-${item.id}-${at}-${n}`).gap(6).items_start().text_size(13)
        .child(div().flex_none().w(12).text_color(picked.has(o?.label) ? t.accent : t.dim).child(picked.has(o?.label) ? "✓" : "•"))
        .child(div().flex_none().text_color(picked.has(o?.label) ? t.accent : t.foreground).child(say(o?.label)))
        .when(Boolean(say(o?.description)), (el) => el.child(div().flex_1().min_w(0).text_color(t.dim).whitespace_normal().child(say(o.description))))))
      .when(!reply && Boolean(none), (el) => el.child(div().text_size(12).text_color(t.dim).child(none)))
      .when(Boolean(reply?.own), (el) => el.child(div().text_size(13).text_color(t.foreground).whitespace_normal().child(`Own answer: ${reply.own}`)))
      .when(Boolean(reply?.files.length), (el) => el.children(reply.files.map((path, n) => div().id(`q-${item.id}-${at}-file-${n}`).text_size(12).text_color(t.muted).whitespace_normal().child(`Attached: ${path}`))))
      .when(Boolean(reply?.note), (el) => el.child(div().text_size(12).text_color(t.muted).whitespace_normal().child(`Note: ${reply.note}`)))
      .when(Boolean(reply?.preview), (el) => el.child(div().px(10).py(8).rounded(6).bg(t.surface).text_size(12).font_family("monospace").text_color(t.muted).whitespace_normal().child(reply.preview)));
  }

  cardList(t) {
    const active = this.activeCard();
    const keys = this.zone === "card" && !this.composing && !this.filesFocus.is_focused() && !this.cardFilesFocus.is_focused();
    return v_flex().id("chat-cards").flex_none().max_h_2_3().overflow_y_scroll().px(12).py(8).border_t(1).border_color(t.border).child(column().gap(8)
      .child(div().text_size(11).text_color(t.dim).child(keys ? `j/k move${active?.questions && tabbed(active) ? " · ←/→ question" : ""} · Space pick · Enter choose · Esc back to chat` : this.composing ? "Press Esc to leave the message box, then a or Tab to answer" : "Press a or Tab to answer"))
      .children(this.visible().map((card) => (card.kind !== "permission" ? this.card : card.request_id ? this.approvalCard : this.permissionCard).call(this, t, card, keys && card.id === active?.id))));
  }

  card(t, card, keyed) {
    this.drawn.add(card.id);
    const state = this.answers.get(card.id) ?? freshState(card);
    const tab = tabbed(card) ? state.tab ?? 0 : 0;
    const here = (n) => keyed && state.cursor === n;
    const done = Boolean(answerOf(card, state));
    const at = (match) => stopOf(card, match, tab, state.stopped);
    const button = (n, id, label, enabled) => div().id(`card-${card.id}-${id}`).px(10).py(4).rounded(6).text_size(12).cursor_pointer()
      .border_1().border_color(here(n) ? t.accent : t.border)
      .text_color(enabled ? t.foreground : t.dim)
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.cardClick(card.id, n, "choose", cx))
      .child(label);
    const reviewing = tabbed(card) && tab === card.questions.length;
    const body = card.unreadable
      ? [div().id(`card-${card.id}-unreadable`).text_size(13).text_color(t.muted).whitespace_normal().child("This question is too large to show in the chat. You can cancel it.")]
      : !tabbed(card)
        ? [this.cardQuestion(t, card, state, card.questions[0], 0, here)]
        : [this.cardTabs(t, card, state, tab), reviewing ? this.cardReview(t, card, state, here, done) : this.cardQuestion(t, card, state, card.questions[tab], tab, here)];
    return v_flex().id(`card-${card.id}`).px(12).py(10).gap(10).rounded(10).border_1().border_color(keyed ? t.accent : t.border).bg(t.surface)
      .child(div().text_size(11).text_color(t.dim).child(state.sending ? (card.request_id ? "Sending your answer…" : "Typing into the terminal…") : this.askedBy(card)))
      .children(body)
      .when(Boolean(state.stopped), (el) => el.child(div().id(`card-${card.id}-stopped`).text_size(12).text_color(t.blocked).whitespace_normal().child(stoppedText(state.stopped))))
      .when(Boolean(state.note) && !state.sending && !state.stopped, (el) => el.child(div().id(`card-${card.id}-note`).text_size(12).text_color(t.blocked).whitespace_normal().child(state.note)))
      .when(!state.sending, (el) => el.child(h_flex().gap(8)
        .when(!state.stopped && !tabbed(card), (row) => row
          .when(!card.unreadable, (el) => el.child(button(at({ submit: true }), "send", "Send answer", done)))
          .child(button(at({ cancel: true }), "cancel", "Cancel question", true)))
        .when(at({ q: tab, next: true }) !== -1, (row) => row.child(button(at({ q: tab, next: true }), "next", "Next", true)))
        .when(!state.stopped && tabbed(card) && !reviewing, (row) => row.child(button(at({ cancel: true }), "cancel", "Cancel question", true)))
        .when(!card.request_id, (row) => row.child(button(at({ back: true }), "back", "Answer in terminal", true)))));
  }

  askedBy(card) {
    const count = tabbed(card) ? ` ${card.questions.length} questions` : "";
    const asker = card.request_id ? askerOf(card, this.feed?.agents()) : null;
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
      .child(label);
    return h_flex().id(`card-${card.id}-tabs`).gap(6).flex_wrap().items_center()
      .child(div().text_size(12).text_color(t.dim).child("←"))
      .children(card.questions.map((q, n) => chip(n, `tab-${n}`, `${answered(card, state, n) ? "☒" : "☐"} ${q.header || `Question ${n + 1}`}`)))
      .child(chip(card.questions.length, `tab-${card.questions.length}`, "✔ Submit"))
      .child(div().text_size(12).text_color(t.dim).child("→"));
  }

  cardReview(t, card, state, here, done) {
    const row = (n, id, label, enabled) => div().id(`card-${card.id}-${id}`).px(8).py(4).rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(here(n), (el) => el.bg(t.selected))
      .on_click((_e, cx) => this.cardClick(card.id, n, "choose", cx))
      .child(div().text_size(13).text_color(enabled ? t.foreground : t.dim).child(label));
    const tab = card.questions.length;
    return v_flex().id(`card-${card.id}-review`).gap(6)
      .child(div().text_size(14).text_color(t.foreground).child("Review your answers"))
      .children(card.questions.map((q, n) => {
        const value = answerFor(q, state.picks[n], ownText(state, n));
        return v_flex().id(`card-${card.id}-review-${n}`).gap(2)
          .child(div().text_size(13).text_color(t.muted).whitespace_normal().child(`● ${q.question}`))
          .child(div().ml(12).text_size(13).text_color(value ? t.foreground : t.blocked).whitespace_normal().child(value ? `→ ${value}` : "→ Not answered yet"));
      }))
      .when(!state.stopped && !state.sending, (el) => el
        .child(row(stopOf(card, { submit: true }, tab), "send", "1. Submit answers", done))
        .child(row(stopOf(card, { cancel: true }, tab), "cancel", "2. Cancel", true)));
  }

  permissionCard(t, card, keyed) {
    this.drawn.add(card.id);
    const state = this.answers.get(card.id) ?? freshPermission();
    const here = (n) => keyed && state.cursor === n;
    const row = (n, id) => div().id(`card-${card.id}-${id}`).px(8).py(4).rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(here(n), (el) => el.bg(t.selected))
      .on_click((_e, cx) => this.cardClick(card.id, n, "choose", cx));
    const who = card.agent_id ? `The ${card.agent_type || "sub"} agent asks for permission` : "Claude asks for permission";
    const shown = state.prompt && !state.sending && !state.stopped;
    const stops = permissionStops(state.prompt, state.stopped);
    return v_flex().id(`card-${card.id}`).px(12).py(10).gap(8).rounded(10).border_1().border_color(keyed ? t.accent : t.border).bg(t.surface)
      .child(div().text_size(11).text_color(t.dim).child(state.sending ? "Typing into the terminal…" : who))
      .child(div().text_size(14).text_color(t.foreground).child(card.tool_name))
      .child(div().px(8).py(6).rounded(6).bg(t.background).text_size(12).font_family("monospace").text_color(t.muted).whitespace_normal().child(callText(card)))
      .when(!state.prompt && !state.sending && !state.stopped, (el) => el.child(div().id(`card-${card.id}-waiting`).text_size(12).text_color(t.dim).whitespace_normal().child(headline(card.tool_name, card.tool_input) ? "Reading the prompt in the terminal." : "The card cannot check this prompt, so answer it in the terminal.")))
      .when(Boolean(shown), (el) => el.children(stops.flatMap((stop, n) => {
        if (stop.back) return [];
        if (stop.amend) {
          const typing = this.typing?.id === card.id && this.typing.q === stop.amend;
          const text = state.texts[stop.amend];
          return [row(n, `amend-${stop.amend}`).child(h_flex().gap(8).items_center()
            .child(div().flex_none().text_color(text.trim() ? t.accent : t.dim).child("✎"))
            .child(typing
              ? div().id(`card-${card.id}-input`).flex_1().min_w(0).px(6).py(2).rounded(6).border_1().border_color(t.accent).bg(t.background)
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => cx.stop_propagation())
                .child(Input.new(this.input).w_full().text_size(13).text_color(t.foreground))
              : div().flex_1().min_w(0).text_size(13).whitespace_normal().text_color(text ? t.foreground : t.dim).child(text || `${AMEND[stop.amend]}…`)))];
        }
        const label = state.prompt.rows[stop.row - 1].label;
        const warning = lasting(label);
        return [row(n, `row-${stop.row}`).child(v_flex().gap(2)
          .child(h_flex().gap(8).items_start()
            .child(div().flex_none().text_color(t.dim).child(`${stop.row}.`))
            .child(div().flex_1().min_w(0).text_size(13).text_color(t.foreground).whitespace_normal().child(say(label))))
          .when(Boolean(warning), (w) => w.child(div().id(`card-${card.id}-warn-${stop.row}`).text_size(12).text_color(t.blocked).whitespace_normal().child(`⚠ ${warning}`))))];
      })))
      .when(Boolean(state.stopped), (el) => el.child(div().id(`card-${card.id}-stopped`).text_size(12).text_color(t.blocked).whitespace_normal().child(stoppedText(state.stopped))))
      .when(!state.sending, (el) => el.child(h_flex().gap(8)
        .child(div().id(`card-${card.id}-back`).px(10).py(4).rounded(6).text_size(12).cursor_pointer()
          .border_1().border_color(here(stops.length - 1) ? t.accent : t.border)
          .text_color(t.foreground)
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.cardClick(card.id, stops.length - 1, "choose", cx))
          .child("Answer in terminal"))));
  }

  approvalCard(t, card, keyed) {
    this.drawn.add(card.id);
    const state = this.answers.get(card.id) ?? freshApproval();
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
    return v_flex().id(`card-${card.id}`).px(12).py(10).gap(8).rounded(10).border_1().border_color(keyed ? t.accent : t.border).bg(t.surface)
      .child(div().text_size(11).text_color(t.dim).whitespace_normal().child(state.sending ? "Sending your answer…" : `${who} asks to use ${card.tool_name}${asker?.description ? ` · ${asker.description}` : ""}`))
      .child(div().text_size(14).text_color(t.foreground).child(card.tool_name))
      .child(card.unreadable
        ? div().id(`card-${card.id}-unreadable`).text_size(13).text_color(t.muted).whitespace_normal().child("The input of this request is too large to show in the chat. You can still allow or deny it.")
        : v_flex().id(`card-${card.id}-input`).px(8).py(6).gap(1).rounded(6).bg(t.background).text_size(12).font_family("monospace")
          .children(card.shown.lines.map((line) => div().text_color(color[line.mark]).whitespace_normal().child(`${sign[line.mark] ?? ""}${line.text}`)))
          .when(card.shown.cut, (el) => el.child(div().id(`card-${card.id}-cut`).text_color(t.dim).child("… more input than the card shows"))))
      .when(card.rules.length > 0, (el) => el.child(div().id(`card-${card.id}-rules`).text_size(12).text_color(t.muted).whitespace_normal().child(`Always allow saves ${card.rules.join(", ")}${card.more ? ` and ${card.more} more` : ""} to this project's local settings.`)))
      .when(!state.sending, (el) => el
        .child(div().id(`card-${card.id}-note-row`).px(8).py(4).rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .when(here(at({ note: true })), (row) => row.bg(t.selected))
          .on_click((_e, cx) => this.cardClick(card.id, at({ note: true }), "choose", cx))
          .child(h_flex().gap(8).items_center()
            .child(div().flex_none().text_color(text.trim() ? t.accent : t.dim).child("✎"))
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
    const row = (n) => div().id(`card-${card.id}-stop-${n}`).px(8).py(4).rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(here(n), (el) => el.bg(t.selected))
      .on_click((_e, cx) => this.cardClick(card.id, n, "toggle", cx));
    return v_flex().id(`card-${card.id}-q-${at}`).gap(4)
      .when(Boolean(q.header), (el) => el.child(div().text_size(11).text_color(t.accent).child(q.header)))
      .child(div().text_size(14).text_color(t.foreground).whitespace_normal().child(q.question))
      .child(div().text_size(11).text_color(t.dim).child(q.multiSelect ? "Choose any" : "Choose one"))
      .children(q.options.map((o, n) => {
        const picked = state.picks[at].includes(n);
        return row(stopOf(card, { q: at, option: n }, at)).child(h_flex().gap(8).items_start()
          .child(div().flex_none().text_color(picked ? t.accent : t.dim).child(q.multiSelect ? (picked ? "☑" : "☐") : (picked ? "●" : "○")))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().text_size(13).text_color(t.foreground).whitespace_normal().child(o.label))
            .when(Boolean(o.description), (el) => el.child(div().text_size(12).text_color(t.muted).whitespace_normal().child(o.description)))
            .when(typeof o.preview === "string", (el) => el.child(div().mt(4).px(8).py(6).rounded(6).bg(t.background).text_size(12).font_family("monospace").text_color(t.muted).whitespace_normal().child(o.preview)))));
      }))
      .child(row(other).when(!card.request_id, (el) => el.on_drop((event, cx) => {
        cx.stop_propagation();
        this.keepDropped(event?.paths, cx, (list, cx) => this.dropOnCard(card, at, list, cx));
      })).child(h_flex().gap(8).items_center()
        .child(div().flex_none().text_color(ownText(state, at).trim() ? t.accent : t.dim).child("✎"))
        .child(typing
          ? div().id(`card-${card.id}-input`).flex_1().min_w(0).px(6).py(2).rounded(6).border_1().border_color(t.accent).bg(t.background)
            .when(!card.request_id, (input) => input.tooltip(ANSWER_TIP))
            .on_key_down((e, cx) => this.chipsKey({ id: card.id, q: at }, e, cx))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => cx.stop_propagation())
            .child(Input.new(this.input).w_full().text_size(13).text_color(t.foreground))
          : div().flex_1().min_w(0).text_size(13).whitespace_normal().text_color(state.texts[at] ? t.foreground : t.dim).child(state.texts[at] || "Type your own answer"))))
      .when((state.files?.[at] ?? []).length > 0, (el) => el.child(div().ml(32).child(this.chipRow(t, `card-${card.id}-files-${at}`, { id: card.id, q: at }, state.files[at]))));
  }

  chipsOf(where) {
    if (where === "box") return this.files;
    return this.answers.get(where.id)?.files?.[where.q] ?? [];
  }

  focusChips(where, at, cx) {
    const list = this.chipsOf(where);
    if (where !== "box" && this.typing) this.endTyping(cx, false, false);
    if (where !== "box") {
      this.active = where.id;
      this.zone = "card";
    }
    this.chipAt = { where, at: at ?? list.length - 1 };
    (where === "box" ? this.filesFocus : this.cardFilesFocus).focus();
    cx.notify();
  }

  removeChip(where, at, cx) {
    if (where === "box") this.setFiles(detach(this.files, at));
    else {
      const card = this.cards.find((c) => c.id === where.id);
      const state = this.answers.get(where.id);
      if (!card || !state || state.sending) return;
      this.answers.set(card.id, detachFrom(card, state, where.q, at));
      this.hovered = null;
    }
    cx.notify();
  }

  leaveChips(where, cx) {
    this.chipAt = null;
    const card = where === "box" ? null : this.cards.find((c) => c.id === where.id);
    if (where === "box") this.box.focus();
    else if (card && this.answers.has(card.id) && !this.answers.get(card.id).sending) this.startTyping(card, where.q);
    else this.h.focus();
    cx.notify();
  }

  chipKeyDown(where, event, cx) {
    cx.stop_propagation();
    const action = chipKey(event);
    if (!action) return;
    const step = chipStep(this.chipsOf(where).length, this.chipAt?.at, action);
    if (step.remove !== undefined) this.removeChip(where, step.remove, cx);
    if (step.back || !this.chipsOf(where).length) return this.leaveChips(where, cx);
    this.chipAt = { where, at: step.at };
    cx.notify();
  }

  chipRow(t, id, where, list) {
    const focus = where === "box" ? this.filesFocus : this.cardFilesFocus;
    const held = this.chipAt?.where;
    const mine = held === where || (held && held !== "box" && where !== "box" && held.id === where.id && held.q === where.q);
    const keyed = Boolean(mine) && focus.is_focused();
    return v_flex().id(id).gap(4)
      .when(where === "box" || Boolean(mine), (el) => el.track_focus(focus))
      .on_key_down((e, cx) => this.chipKeyDown(where, e, cx))
      .child(h_flex().flex_wrap().gap(6).children(list.map((path, at) => this.chip(t, `${id}-${at}`, path, keyed && this.chipAt.at === at, where, at))))
      .when(keyed, (el) => el.child(div().text_size(11).text_color(t.dim).child("←/→ pick · Backspace removes · Esc back to typing")));
  }

  chip(t, id, path, selected, where, at) {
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
        this.focusChips(where, at, cx);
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
          this.removeChip(where, at, cx);
        })
        .child("×")));
  }

  crew() {
    if (!this.feed?.ready) return [];
    const now = Date.now();
    if (this.chat) return sessionCrew({ turns: this.feed.turns(), stat: this.feed.lead(), state: this.chat.end ? "idle" : this.chat.hostState, cards: this.visible(), tasks: this.feed.agents(), now });
    const lead = claudeIn(terminals(), this.terminal) ? leadAgent(this.feed.turns(), this.feed.lead(), this.agentStatus(), this.visible()[0]) : null;
    return [...activity(lead ? [lead] : [], now), ...activity(this.feed.agents(), now)];
  }

  noteRunning(crew) {
    const rows = runningRows(crew);
    const key = rowsKey(rows);
    if (key === this.runningKey) return;
    this.runningKey = key;
    this.log("agents running", { terminal: this.terminal, transcript: this.feed?.files.main ?? null, rows });
  }

  dock(t) {
    const crew = this.crew();
    this.noteRunning(crew);
    return [...(this.visible().length ? [this.cardList(t)] : []), ...this.entry(t), ...(crew.length ? this.strip(t, crew) : [])];
  }

  entry(t) {
    if (this.backOffered()) return [h_flex().id("chat-back").flex_none().px(12).py(8).border_t(1).border_color(t.border).child(div().flex_1())
      .child(this.endButton(t, "chat-back-terminal", "Back to terminal", false, () => this.backToTerminal()))];
    if (!this.chat) return this.box ? [this.composer(t)] : [];
    if (this.switching) return [h_flex().id("chat-switching").flex_none().gap(6).items_center().px(12).py(8).border_t(1).border_color(t.border).text_size(12).text_color(t.dim)
      .child(div().flex_none().frames(SPINNER, 90))
      .child(div().min_w(0).whitespace_normal().child("Opening Claude Code in a terminal in this pane's place…"))];
    if (this.chat.end) return this.chat.end.kind === "ended" ? [this.endBar(t)] : [];
    const link = this.chat.link === false ? [div().id("chat-link").flex_none().px(12).py(4).border_t(1).border_color(t.border).text_size(12).text_color(t.blocked).child("Reconnecting…")] : [];
    return [...link, this.composer(t)];
  }

  endBar(t) {
    const { end, resume, machine } = this.chat;
    const offered = resumable(end);
    const listed = offered ? [] : unsentShown(end);
    const kept = !offered ? listed.length : this.chat.put ? 0 : this.leftOver(end.unsent).length;
    const note = resume?.failure ? resumeText(resume.failure, machine) : resume?.busy ? installText(resume.install, machine) ?? "Resuming the session…" : null;
    return v_flex().id("chat-ended").flex_none().px(12).py(8).border_t(1).border_color(t.border).child(column().gap(6)
      .child(h_flex().gap(8).items_center()
        .child(div().id("chat-ended-reason").flex_1().min_w(0).text_size(12).text_color(t.foreground).whitespace_normal().child(endText(end, kept)))
        .when(offered, (el) => el.child(this.endButton(t, "chat-resume", "Resume", resume?.busy, (cx) => this.resume(cx))))
        .when(end.reason === "session-not-found", (el) => el.child(this.endButton(t, "chat-new", "New chat", this.chat.fresh, (cx) => this.newChat(cx)))))
      .children(listed.map((text, n) => TextView.markdown(`chat-ended-unsent-${n}`, codeFence(text)).raw_html(false).on_link_click(() => {})
        .text_size(12).w_full().min_w(0).scrollable(false).selectable(true)))
      .when(Boolean(note), (el) => el.child(div().id("chat-ended-note").text_size(12).text_color(resume?.failure ? t.blocked : t.dim).whitespace_normal().child(note))));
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
    if (act === "files") return this.chipsKey("box", event, cx);
    if (!act) return;
    cx.stop_propagation();
    if (act === "pick") this.pick(cx);
    else this.clearDraft(cx);
  }

  chipsKey(where, event, cx) {
    if (boxKey(event) !== "files" || !this.chipsOf(where).length) return;
    cx.stop_propagation();
    this.focusChips(where, undefined, cx);
  }

  composer(t) {
    const { sending, stopping, note } = this.compose;
    const text = this.box.value();
    const offered = sendButton({ sending, stopping, text: withPaths(text, this.files), working: this.working() });
    const send = offered;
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
    const sendIcon = sending || stopping ? null : SEND_ICONS[send.label];
    const items = this.menuItems(text);
    const loading = this.menuLoading(text);
    return v_flex().id("chat-composer").flex_none().px(12).py(8).border_t(1).border_color(t.border).child(column().gap(6)
      .when(Boolean(note), (el) => el.child(div().id("chat-composer-note").text_size(12).text_color(t.blocked).whitespace_normal().child(note)))
      .when(Boolean(this.chat), (el) => el.child(this.controlsRow(t)))
      .when(Boolean(this.compose.menu), (el) => el.child(this.menuOpen(t, this.compose.menu)))
      .when(items.length > 0, (el) => el.child(this.commandList(t, items)))
      .when(loading, (el) => el.child(div().id("chat-commands-loading").px(8).py(3).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12).text_color(t.dim).child("Loading this session's commands…")))
      .child(v_flex().id("chat-compose-field").px(4).py(4).gap(6).rounded(8).border_1().border_color(this.composing ? t.accent : t.border).bg(t.background)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => this.box.focus())
        .when(this.files.length > 0, (el) => el.child(div().px(4).pt(2).child(this.chipRow(t, "chat-files", "box", this.files))))
        .child(h_flex().id("chat-composer-row").gap(2).items_end()
          .child(button("chat-compose-files", PAPERCLIP_ICON, "Attach files", "Attach files · ⌘O, or drop them anywhere · ⌥⇥ moves to them", true, (cx) => this.pick(cx)))
          .child(div().id("chat-compose-box").relative().flex_1().min_w(0).p(COMPOSE_PAD)
            .on_key_down((e, cx) => this.composeKey(e, cx))
            .when(items.length > 0 || loading, (el) => Object.entries(MENU_ACTIONS).reduce((box, [act, action]) => box.on_action(action, (_e, cx) => this.menuAction(act, cx)), el.key_context(MENU_CONTEXT)))
            .child(Textarea.new(this.box).id("chat-compose-input").w_full().p(0).text_size(COMPOSE_TEXT).line_height(COMPOSE_LINE).text_color(t.foreground))
            .when(!text, (el) => el.child(div().id("chat-compose-hint").absolute().top(COMPOSE_PAD).left(COMPOSE_PAD).right(COMPOSE_PAD).truncate().text_size(COMPOSE_TEXT).line_height(COMPOSE_LINE).text_color(t.dim).child(COMPOSE_HINT))))
          .when(Boolean(text || this.files.length), (el) => el.child(button("chat-compose-clear", CLEAR_ICON, "Clear the message", "Clear · ⌘⇧⌫", !sending, (cx) => this.clearDraft(cx))))
          .child(button("chat-compose-send", sendIcon, send.label, SEND_TIPS[send.label] ?? send.label, Boolean(send.act), (cx) => (send.act === "stop" ? this.stopTurn(cx) : this.sendNow(cx)))))));
  }

  controlsRow(t) {
    const shown = this.controlValues();
    const live = this.controlsReady();
    const waiting = !live && !this.chat.end;
    const labels = { model: shown.model?.label ?? "Model", mode: modeLabel(shown.mode), effort: effortLabel(shown.effort) };
    const chip = (key) => {
      const busy = Boolean(this.controls?.sending(CONTROL_COMMANDS[key]));
      return h_flex().id(`chat-control-${key}`).flex_none().min_w(0).max_w(200).px(8).py(2).gap(4).items_center().rounded(6).border_1()
        .border_color(this.picker === key ? t.accent : t.border)
        .text_size(12).text_color(live ? t.foreground : t.dim)
        .accessibility_label(CONTROL_NAMES[CONTROL_COMMANDS[key]])
        .tooltip(CONTROL_NAMES[CONTROL_COMMANDS[key]])
        .disabled(!live)
        .when(live, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!live) return;
          this.picker = this.picker === key ? null : key;
          this.confirming = null;
          cx.notify();
        })
        .child(div().min_w(0).truncate().child(labels[key]))
        .child(busy ? div().flex_none().text_color(t.dim).frames(SPINNER, 90) : div().flex_none().text_color(t.dim).child("▾"));
    };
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
          .child(div().flex_1().min_w(0).truncate().child(option.label))))))
      .when(Boolean(this.confirming && live), (el) => el.child(this.modeConfirm(t)))
      .child(h_flex().id("chat-control-row").gap(6).items_center().child(chip("model")).child(chip("mode")).child(chip("effort"))
        .when(waiting, (el) => el.child(div().id("chat-controls-wait").min_w(0).text_size(12).text_color(t.dim).whitespace_normal().child("You can change these once Claude Code has started."))));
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

  menuOpen(t, name) {
    return h_flex().id("chat-composer-menu").gap(8).items_center().text_size(12).text_color(t.foreground)
      .child(div().flex_1().min_w(0).whitespace_normal().child(`The /${name} menu is open in the terminal. Answer it there.`))
      .child(div().id("chat-composer-terminal").flex_none().px(10).py(4).rounded(6).border_1().border_color(t.border).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.compose = { ...this.compose, menu: null };
          this.leave();
          cx.notify();
        })
        .child("Show terminal"));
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

  strip(t, crew) {
    const now = Date.now();
    return [
      div().id("chat-agents").flex_none().px(12).pt(CREW_PAD).pb(2).border_t(1).border_color(t.border).text_size(11).text_color(t.dim).child(column().child(this.chat ? sessionHeading(crew, this.visible()) : crewHeading(crew))),
      v_flex().id("chat-agents-list").flex_shrink(1).min_h(0).max_h(CREW_ROWS * CREW_ROW_HEIGHT + CREW_PAD).px(12).pb(CREW_PAD).overflow_y_scroll()
        .child(column().children(crew.map((agent) => this.crewRow(t, agent, agent.waiting ? { ...crewLine(agent, now), status: "waiting", note: agent.waiting } : crewLine(agent, now))))),
    ];
  }

  crewRow(t, agent, line) {
    const mark = div().flex_none().w(10);
    return h_flex().id(`agent-${agent.agentId}`).flex_none().h(CREW_ROW_HEIGHT).pl(Number.isFinite(agent.depth) ? Math.max(0, agent.depth - 1) * 12 : 0).gap(6).items_center().text_size(12).text_color(t.dim)
      .child(line.status === "running" ? mark.text_color(t.working).frames(SPINNER, 90) : mark.text_color(line.status === "done" ? t.dim : t.blocked).child({ failed: "✕", waiting: "?" }[line.status] ?? "✓"))
      .child(svg(iconOf({ kind: "agent" })).flex_none().size(12))
      .child(div().id(`agent-${agent.agentId}-name`).flex_none().max_w(CREW_NAME_WIDTH).min_w(0).truncate().text_color(t.foreground).child(line.name))
      .child(div().flex_1().min_w(0).truncate().child(say(line.what)))
      .when(line.status !== "running", (el) => el.child(div().flex_none().text_color(line.status === "done" ? t.dim : t.blocked).child(line.note ?? line.status)))
      .when(Boolean(line.tokens), (el) => el.child(div().flex_none().child(line.tokens)))
      .when(Boolean(line.ran), (el) => el.child(div().flex_none().child(line.ran)));
  }

  lost(t) {
    return div().id("chat-lost").flex_none().px(12).py(6).border_b(1).border_color(t.border).text_size(12).text_color(t.blocked).whitespace_normal().cursor_pointer()
      .on_click((_e, cx) => {
        this.h.focus();
        this.learnPane();
        cx.notify();
      })
      .child("This panel cannot tell which pane it is, so its alerts cannot bring you here. Click here to fix it.");
  }

  render() {
    if (this.launcher) return this.continuing ? this.continueView() : div();
    this.drawn = new Set();
    const t = palette(theme());
    if (this.terminal) this.askedLatest();
    this.observe();
    if (this.feed && this.feed.version !== this.seen) this.refresh();
    const starting = this.startingState();
    return v_flex().id("agent-chat").relative().size_full().min_h(0).bg(t.background).text_color(t.foreground)
      .track_focus(this.h)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_mouse_down("left", () => this.h.focus())
      .when(Boolean(this.box), (el) => el.on_drop((event, cx) => this.dropAnywhere(event?.paths, cx)))
      .when(Boolean(this.terminal) && !this.pane, (el) => el.child(this.lost(t)))
      .when(Boolean(this.chat?.showHost), (el) => el.child(this.hostPanel(t)))
      .child(this.body(t))
      .when(Boolean(starting && this.list?.length), (el) => el.child(this.startingLine(t, starting)))
      .children(this.dock(t))
      .when(Boolean(this.viewer), (el) => el.child(this.viewing(t)));
  }
}
