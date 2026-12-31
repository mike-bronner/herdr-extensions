import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Popup, ScrollHandle } from "gpui-base";
import { agents, appHome, checking, closeOverlay, home, layout, machines, nextCommand, notify, openOverlay, panes, props, readTextFile, run, setAgentOrder, setShared, settings, shared, spaces, terminals, theme, updates, window } from "herdr";
import { COLORS, EDGE, FILTERS, Kept, PILL, Same, SIDEBAR, STAMPS, TOP as TOP_BLOCK, age, ageWords, arrange, collapse, collapsed, expand, filterOf, findNode, filtered, fitting, foldedSections, gather, hangsOnBranch, ignoresIn, ignoresOf, inProject, isOpen, markFill, openProjects, openWidth, projectOf, rowStart, projects, save, setFilter, setFolded, setOpen, setProject, showPane, spaceColors, spans, stampOf, toggleProject, usageRings } from "./model.js";
import { AWAY, CURRENT, HALO, HEADING, OPENING as OPENING_WORDS, REASON, STATUS, STATUS_TIP, WORKTREE, assignedWords, checksTip, conflictsTip, issueBadge, issueCard, facesFit, issueWidth, MARK_WIDTH, pillWidth, prTip, stackTip, threadsTip, tipped, upper, authorFace, authorLabel, awayMark, behindWords, cardGround, checksMark, CONFLICTS, checksWords, countPill, diffWords, faceLabel, pullMark, stackWords, stacked, glyph, grounded, halo, issueWords, prLabel, prPill, programIcon, projectMark, reviewerFaces, openingMark, ringLabel, statusMark, threadWords, usageRing, veil } from "./look.js";
import { BRANCHES, Branches, Checkouts, Worktrees, branchHere, localBranches, places } from "./repos.js";
import { CAP, DETAILS, Details, KINDS, MORE, PULLS, Pulls, SEARCH, Search, addressedBy, askable, batches, detailOf, headKey, heldConflicts, holding, holdsAt, moreOf, pullOf, searchOf, shownChecks, withConflicts, withDetails, withFacts, withIssue } from "./pulls.js";
import { AVATARS, Avatars, avatarOf, loginOf } from "./avatars.js";
import { HOSTED, withChats } from "./chats.js";
import { MERGES, Merges, mergeClones, mergeFor, mergesOf } from "./merges.js";
import { CLONES, Clones, Matches, OPENING, SETTLE, clonesOf, localOf, named, openPull, plain, question, spaceAt, usable, worktreeRoot, worktreeable } from "./clones.js";

const PARTS = ["top", "list", "peek", "ask", "clones"];
const REACH = "keyboard";
const STILL = 250;
const TRIES = 2;
const TOP = 46;
const LOOK = 1000;
const MINUTE = 60000;
const AGAIN = 10000;
const GAP = 4;
const SHUT_GRACE = 400;
const VIEW = 1200;
const OVER = 320;
const RAIL_GAP = 6;
const INNER = 2;
const FOLD = 6;
const ROWS_FOOT = 8;
const RAIL_PAD = 10;
const LIST_PAD = 10;
const CARD_PAD = 8;
const ROW_INSET = 2 * (LIST_PAD + CARD_PAD + 1);
const PULL_GAP = 4;
const TIGHT_GAP = 2;
const GUESS = { heading: 28, pr: 74, agent: 52, more: 20, head: 34, line: 28, row: 26, "rail-pr": 52, "rail-agent": 50, "rail-card": 56, "rail-row": 28, "rail-gap": 6 };
const guess = shape => GUESS[shape.split(":")[0]] ?? 40;
const zoomOf = () => Number(settings()?.zoom) || 1;
const PROJECT_PILL = "glass-sidebar-project";
const ALL_PROJECTS = "All projects";
const WORKTREE_BUTTON = "glass-sidebar-worktree";
const PICKER = { width: 460, height: 420 };
const SIZES = { open: { width: 560, height: 480 }, new: { width: 440, height: 260 } };
const ACTIONS = [{ key: "open", label: "Open worktree", icon: "git-branch" }, { key: "new", label: "New worktree", icon: "plus" }, { key: "other", label: "Other project\u2026", icon: "folder" }];
const openWorktree = (action, where) => openOverlay({ mod: "worktree", kind: "dialog", ...SIZES[action], props: { ...where, action } });
const pickProject = () => openOverlay({ mod: "glass-sidebar", kind: "dialog", ...PICKER, props: { part: "clones" } });
const tildeOf = (path, userHome) => userHome && path.startsWith(`${userHome}/`) ? `~${path.slice(userHome.length)}` : path;
const stop = (_e, cx) => cx.stop_propagation();
const listed = (saved, userHome) => clonesOf(saved).map(c => ({ ...c, name: plain(c.name, 120), place: plain(tildeOf(c.path, userHome), 300) }))
  .sort((a, b) => a.name.localeCompare(b.name) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const BUTTONS = ["left", "right", "middle", "back", "forward"];
const USAGE_WINDOW = "usage.window";
const NEEDS_YOU = "glass-sidebar.needs-you";
const openUsage = () => { try { run(USAGE_WINDOW); } catch {} };
const usageLabel = rings => ["Open usage", ...rings.map(ringLabel)].join(". ");
const kindWord = main => main === true ? "main checkout" : main === false ? "worktree" : null;
const branchName = r => r.branch ?? (r.detached ? "detached" : null);
const folded = (line, open) => line.rows.length ? (open ? "expanded" : "collapsed") : null;
const otherRepo = (card, line) => line.repo && line.repo !== card.name ? line.repo : null;
const lineWords = (card, line, named = true) => [...(!card.repo ? [] : line.main === null ? [card.project] : [named ? otherRepo(card, line) : null, kindWord(line.main), branchName(line)]), line.count];
const current = card => card.active ? CURRENT : null;
const lineLabel = (card, line, open, machine) => [otherRepo(card, line) ?? card.name, current(card), machine, ...lineWords(card, line, false), folded(line, open)].filter(Boolean).join(", ");
const repoLabel = (card, open, machine) => [card.name, current(card), machine, ...card.lines.map(l => lineWords(card, l).filter(Boolean).join(" ")), card.rows.length ? (open ? "expanded" : "collapsed") : null].filter(Boolean).join(", ");
const rowLabel = r => [r.title, ...(r.checkout ? [r.card.name, kindWord(r.checkout.main), branchName(r)] : [r.project]), STATUS[r.status]].filter(Boolean).join(", ");
const agentOf = card => [card.lead, ...card.rows].find(r => r?.kind === "agent") ?? null;
const agentWords = r => r && [r.program?.name, "agent session open"].filter(Boolean).join(" ");
const foldWords = shut => shut ? "collapsed" : "expanded";
const waitedOf = card => card.url && card.kind === "review" && Number.isFinite(card.pr.requested) ? card.pr.requested : null;
const waitWords = card => waitedOf(card) === null ? null : `waiting ${ageWords(Date.now() - waitedOf(card))}`;
const extraWords = card => card.extra.length ? `${card.extra.length} more: ${card.extra.map(pr => `${prLabel(pr)}, ${pr.title}`).join("; ")}` : null;
const cardLabel = (card, machine) => !card.pr ? [REASON[card.reason], current(card), rowLabel({ ...card.lead, status: card.status }), machine].filter(Boolean).join(", ") : [REASON[card.reason], waitWords(card), current(card), prLabel(card.pr), card.pr.title, extraWords(card), agentWords(agentOf(card)), card.url ? card.repo : card.name, machine, authorLabel(card.pr), assignedWords(card.pr), kindWord(card.main), card.branch, checksWords(shownChecks(card.pr)), stackWords(card.pr),
  diffWords(card.pr), card.pr.conflicts ? CONFLICTS : null, threadWords(card.pr), behindWords(card.pr), issueWords(card.pr), ...card.pr.reviewers.map(faceLabel), ...card.rows.map(r => `${r.title} ${STATUS[r.status].toLowerCase()}`), card.opening ? OPENING_WORDS : card.url ? awayWords(card) : card.place ? NO_PANE : null].filter(Boolean).join(", ");
const heldOf = card => card.active ? card.key : null;
const awayWords = card => worktreeable(card) ? WORKTREE : AWAY;
const absolute = path => typeof path === "string" && path.startsWith("/");
const askOf = ask => ask && typeof ask.repo === "string" && typeof ask.fork === "boolean" && typeof ask.branch === "string" && (!ask.fork || typeof ask.head === "string") && Number.isInteger(ask.number) && Array.isArray(ask.clones)
  && ask.clones.length > 0 && ask.clones.every(c => absolute(c?.path) && typeof c.name === "string") ? ask : null;
const openingOf = (saved = shared(OPENING)) => saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
const opened = saved => Boolean(saved) && typeof saved === "object" && Object.hasOwn(saved, "opened");
const asking = saved => Boolean(saved) && typeof saved === "object" && typeof saved.asking === "string";
const ASK = { width: 440, height: 270 };
const holds = (card, opening = openingOf()) => {
  const url = card.pr?.url;
  return typeof url === "string" && Object.hasOwn(opening, url) && !(opened(opening[url]) && card.rows.length > 0);
};
const livePanes = () => withChats(panes(), terminals(), shared(HOSTED));
const HERE = "This computer";
const NO_PANE = "no pane open, opens a new space";
const CHIP = { all: "All", mine: "Mine", review: "To review" };
const AWAY_HEADING = "On GitHub only";
const MORE_WORDS = { loading: "loading more", failed: "could not load more, try again" };
const step = (filter, by) => FILTERS[Math.min(Math.max(FILTERS.indexOf(filter) + by, 0), FILTERS.length - 1)];
const EPS = 0.5;
const stacking = (heads, starts, sizes, gap, area, least) => {
  const room = i => sizes[i] + gap, sum = list => list.reduce((total, i) => total + room(i), 0);
  const widest = heads.reduce((most, i) => Math.max(most, room(i)), 0), slots = widest ? Math.max(0, Math.floor((area - least) / widest)) : 0;
  const ups = (y, cap) => {
    const got = [];
    for (const i of heads) {
      if (starts[i] - y > sum(cap > 1 ? got.slice(1 - cap) : []) + EPS && starts[i] + sizes[i] - y > sum(cap > 0 ? got.slice(-cap) : []) + EPS) break;
      got.push(i);
    }
    return cap > 0 ? got.slice(-cap) : [];
  };
  const downs = (y, cap) => {
    const got = [];
    for (let n = heads.length - 1; n >= 0; n--) {
      if (starts[heads[n]] + sizes[heads[n]] - y < area - sum(heads.slice(n + 1, n + cap)) - EPS && starts[heads[n]] - y < area - sum(heads.slice(n + 1, n + 1 + cap)) - EPS) break;
      got.unshift(heads[n]);
    }
    return got.slice(0, Math.max(0, cap));
  };
  const config = y => {
    let top = ups(y, Infinity), bottom = downs(y, Infinity);
    if (top.length + bottom.length > slots || bottom[0] <= top.at(-1)) {
      const below = Math.min(bottom.length, Math.max(slots - top.length, Math.floor(slots / 2)));
      top = ups(y, Math.min(top.length, slots - below));
      bottom = downs(y, below);
    }
    bottom = bottom.filter(j => !(j <= top.at(-1)));
    return { top, bottom, up: sum(top), down: sum(bottom), sig: `${top}|${bottom}` };
  };
  const search = (lo, hi, low) => {
    for (let n = 0; n < 40; n++) {
      const mid = (lo + hi) / 2;
      if (low(mid)) lo = mid;
      else hi = mid;
    }
    return [lo, hi];
  };
  config.upTo = top => heads.length ? top - config(search(top - area - 1, top, y => y + config(y).up <= top + EPS)[0]).up : top;
  config.downTo = bottom => heads.length ? bottom - area + config(search(bottom - area - 1, bottom, y => y + area - config(y).down < bottom - EPS)[1]).down : bottom - area;
  return config;
};
const sheetInset = root => { const p = findNode(root, "work-body")?.padding; return Array.isArray(p) ? p[0] ?? 0 : Number.isFinite(p) ? p : 0; };
const openMachines = () => openOverlay({ mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } });

export default class GlassSidebar extends View {
  init(_props, cx) {
    this.part = PARTS.includes(props()?.part) ? props().part : null;
    this.focus = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.menuScroll = ScrollHandle.new();
    this.menu = false;
    this.pick = 0;
    this.options = [];
    this.actions = [];
    this.here = null;
    this.shutAt = -Infinity;
    this.shutMenu = null;
    this.at = 0;
    this.stops = [];
    this.peeked = null;
    this.shut = false;
    this.git = new Checkouts();
    this.trees = new Worktrees();
    this.many = false;
    this.heldFor = "";
    this.heldNow = "";
    this.pulls = new Pulls(shared(PULLS));
    this.search = new Search(shared(SEARCH));
    this.details = new Details(shared(DETAILS));
    this.avatars = new Avatars(shared(AVATARS));
    this.clones = new Clones(shared(CLONES));
    this.merges = new Merges(shared(MERGES));
    this.branches = new Branches(shared(BRANCHES));
    this.working = new Set();
    this.choice = 0;
    this.answered = false;
    this.same = { search: new Same(), details: new Same(), own: new Same() };
    this.worn = { found: new WeakMap(), own: new WeakMap() };
    this.kept = { looks: new Kept(([faces, details]) => ({ faces, details: this.sameDetails(details) })), pulls: new Kept(raw => ({ raw })), search: new Kept(saved => this.samePulls(searchOf(saved))), clones: new Kept(clonesOf), merges: new Kept(mergesOf), held: new Kept(localBranches), picked: new Kept(saved => ({ ready: Array.isArray(saved), all: listed(saved, home()) })) };
    this.matches = new Matches();
    this.dressed = 0;
    this.gathered = 0;
    this.grouped = 0;
    this.sizes = new Map();
    this.shapes = new Map();
    this.band = null;
    this.reveal = undefined;
    this.placed = null;
    this.drawnFor = null;
    this.limit = Infinity;
    this.fill = 0;
    this.room = 0;
    this.sig = "";
    this.signAt = () => "";
    this.fixed = new Map();
    this.tops = new Map();
    this.tallest = new Map();
    this.after = null;
    this.pin = null;
    this.wheel = (e, cx) => {
      const pinned = this.pin !== null;
      this.pin = null;
      if (pinned || this.strays(Math.abs(e?.delta?.y ?? 0) / zoomOf())) cx.notify();
    };
    this.moved = (_e, cx) => { if (this.strays()) cx.notify(); };
    this.tall = 0;
    this.space = null;
    const sized = key => (size, cx) => {
      const h = size?.height / zoomOf();
      if (!(h >= 0)) return;
      this[key] = h;
      if (this.drawnFor !== null && Math.abs(h - this.drawnFor) > 1) cx.notify();
    };
    this.resized = sized("tall");
    this.spaced = sized("space");
    if (checking() || !this.part) return;
    if (this.part === "ask") return this.focus.focus();
    if (this.part === "clones") return this.startPicker();
    if (this.part === "list" && Object.keys(openingOf()).length) save(OPENING, {});
    if (this.part === "top") cx.timer.every(STILL, () => this.fit(layout()));
    if (this.part === "list" && Object.keys(moreOf(shared(MORE))).length) setShared(MORE, {});
    if (this.part === "list" && KINDS.some(kind => searchOf(shared(SEARCH))[kind].length > CAP)) save(SEARCH, this.search.shown());
    if (this.part !== "top") {
      this.look(cx);
      cx.timer.every(LOOK, cx => {
        if (this.behind() || this.strays() || this.released()) cx.notify();
        this.look(cx);
        this.pull(cx);
        if (this.part === "list") this.start(cx);
        this.ready();
      });
    }
    if (this.part === "peek") return;
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "open") {
          if (this.part === "list") this.start(cx);
          continue;
        }
        if (!this.takes(command)) continue;
        this.focus.focus();
        cx.notify();
      }
    });
  }

  behind() {
    const now = Date.now(), stopped = this.triedAt !== undefined && !(this.drewAt >= this.triedAt);
    return window()?.visible !== false && (stopped ? now - this.triedAt >= AGAIN : now - this.drewAt >= MINUTE);
  }

  readied(task) {
    return async cx => {
      await task(cx);
      this.ready();
    };
  }

  ready() {
    if (this.part !== "list" || window()?.visible === false) return;
    const { data } = this.data(), project = projectOf(), rail = collapsed(layout());
    this.order(data, rail ? new Set() : foldedSections());
    this.arranged(data, filterOf(), project);
    this.others(data, project);
    if (rail) return;
    this.projectsOf(data, project);
    this.counts(data, project);
  }

  look(cx) {
    const where = places(spaces(), livePanes()), repos = new Map();
    for (const place of this.git.take(where, Date.now())) cx.spawn(this.readied(async cx => {
      if (await this.git.look(place)) cx.notify();
    }));
    for (const { machine, cwd, key } of where.values()) {
      const c = this.git.at(key);
      if (c && !repos.has(c.repo)) repos.set(c.repo, { key: c.repo, machine, cwd });
    }
    for (const repo of this.trees.take(repos, Date.now())) cx.spawn(this.readied(async cx => {
      if (await this.trees.look(repo)) cx.notify();
    }));
  }

  machineOf(card) {
    return this.many && !card.url ? card.machine ?? HERE : null;
  }

  machineTag(t, id, card) {
    return div().id(`${id}-machine`).flex_none().max_w(96).truncate().text_size(11).text_color(t.dim).child(this.machineOf(card));
  }

  pull(cx) {
    if (this.part !== "list" || window()?.visible === false) return;
    const all = spaces(), ps = livePanes(), where = places(all, ps), heads = new Map();
    const checkoutOf = p => where.has(p.pane) ? this.git.at(where.get(p.pane).key) : null;
    for (const { checkout: c, branch, rows } of gather({ panes: ps, spaces: all, agents: [], checkoutOf }).checkouts) {
      const place = where.get(rows[0].pane);
      if (branch) heads.set(headKey(c.repo, branch), { machine: place.machine, cwd: place.cwd, branch });
    }
    const wanted = this.pulls.due(heads, Date.now());
    const publish = () => {
      const shown = this.pulls.shown();
      if (JSON.stringify(shown) !== JSON.stringify(shared(PULLS) ?? {})) save(PULLS, shown);
    };
    if (!wanted.length) publish();
    for (const head of wanted) cx.spawn(this.readied(async () => {
      await this.pulls.look(head, () => [...this.search.shown().mine, ...this.search.shown().review]);
      publish();
    }));
    const shareSearch = () => {
      const found = this.search.shown();
      if (JSON.stringify(found) !== JSON.stringify(shared(SEARCH) ?? {})) save(SEARCH, found);
    };
    const settleMore = (kinds, state) => {
      const rest = moreOf(shared(MORE));
      for (const kind of kinds) {
        const next = state(rest[kind]);
        if (next) rest[kind] = next;
        else delete rest[kind];
      }
      if (JSON.stringify(rest) !== JSON.stringify(moreOf(shared(MORE)))) setShared(MORE, rest);
    };
    const loading = KINDS.find(kind => moreOf(shared(MORE))[kind] === "loading" && this.search.after[kind] !== undefined);
    if (loading && this.search.after[loading] === null) settleMore([loading], () => null);
    else if (loading && this.search.take()) cx.spawn(this.readied(async () => {
      const done = await this.search.more(loading, () => Object.values(this.pulls.shown()));
      shareSearch();
      if (done) this.details.at = null;
      settleMore([loading], () => done ? null : "failed");
    }));
    if (this.search.due(Date.now())) cx.spawn(this.readied(async () => {
      const done = await this.search.look(() => Object.values(this.pulls.shown()));
      shareSearch();
      if (done) settleMore(KINDS, state => state === "failed" ? null : state);
      else settleMore(KINDS.filter(kind => this.search.after[kind] === undefined), state => state === "loading" ? "failed" : state);
    }));
    this.ask(cx);
    this.fetchFaces(cx);
    if (this.clones.due(Date.now())) cx.spawn(this.readied(async () => {
      await this.clones.look(home());
      const found = this.clones.shown();
      if (this.clones.scanned && JSON.stringify(found) !== JSON.stringify(shared(CLONES))) save(CLONES, found);
    }));
    const shareMerges = () => {
      const shown = this.merges.shown();
      if (JSON.stringify(shown) !== JSON.stringify(shared(MERGES) ?? {})) save(MERGES, shown);
    };
    const known = new Set([...this.pulls.last.values(), ...Object.values(this.pulls.shown()), ...this.search.shown().mine, ...this.search.shown().review].map(pr => pr?.url));
    const feed = this.data().data.feed, jobs = this.merges.due(feed.map(card => ({ pr: card.pr, clones: mergeClones(card) })), Date.now());
    if (this.search.shown().me) this.merges.keep(known);
    shareMerges();
    for (const job of jobs) cx.spawn(this.readied(async () => {
      await this.merges.look(job);
      shareMerges();
    }));
    const shareBranches = () => save(BRANCHES, this.branches.shown()), reads = new Map();
    for (const card of feed) if (hangsOnBranch(card)) for (const { path, common } of card.homes ?? []) if (!reads.has(common)) reads.set(common, { key: common, machine: null, cwd: path });
    if (this.branches.keep(new Set([...reads.keys(), ...this.kept.clones.of(stampOf(CLONES), () => shared(CLONES)).map(c => c.common)]))) shareBranches();
    for (const clone of this.branches.take(reads, Date.now())) cx.spawn(this.readied(async () => {
      if (await this.branches.look(clone)) shareBranches();
    }));
  }

  act(card) {
    const go = this.go(card);
    return card.pr?.url ? cx => { if (!holds(card)) go(cx); } : go;
  }

  go(card) {
    if (!card.url) return card.place ? () => run("space.new", { folder: card.place.folder, machine: card.place.machine ?? "" }) : () => showPane(card.lead);
    if (!worktreeable(card)) return cx => cx.open_url(card.url);
    return cx => {
      save(OPENING, { ...openingOf(), [card.url]: { repo: card.repo, branch: card.pr.branch, number: card.pr.number, title: card.pr.title, fork: card.pr.fork, head: card.pr.head, clones: card.clones } });
      if (this.part === "list") this.start(cx);
      else run("glass-sidebar.open");
    };
  }

  start(cx) {
    this.settleOpened();
    for (const [url, saved] of Object.entries(openingOf())) {
      if (opened(saved) || asking(saved) || this.working.has(url)) continue;
      this.working.add(url);
      cx.spawn(this.readied(async cx => {
        const ask = askOf(saved);
        let made = false, overlay = null;
        try {
          if (!ask) throw new Error("Glass could not read what to open.");
          const userHome = home(), root = worktreeRoot(await readTextFile(`${appHome()}/settings.json`), userHome);
          const { folder, notices, asking: asks } = await openPull(ask, { root, home: userHome, login: searchOf(shared(SEARCH)).me, agreed: saved.agreed === true });
          if (asks) overlay = openOverlay({ mod: "glass-sidebar", kind: "dialog", ...ASK, props: { part: "ask", url } });
          else {
            const all = spaces(), ps = livePanes(), where = places(all, ps);
            const space = spaceAt(gather({ panes: ps, spaces: all, agents: [], checkoutOf: p => where.has(p.pane) ? this.git.at(where.get(p.pane).key) : null }).rows, folder);
            if (space) run("space.select", { id: space });
            else run("space.new", { folder, machine: "" });
            if (notices.length) notify({ title: `Opened #${ask.number} in a worktree`, body: notices.join("\n"), level: "warning" });
            made = true;
          }
        } catch (error) {
          notify({ title: ask ? `Could not open #${ask.number} in a worktree` : "Could not open a worktree", body: String(error?.message ?? error), level: "error" });
        }
        this.working.delete(url);
        const rest = { ...openingOf() };
        if (overlay !== null && !Object.hasOwn(rest, url)) closeOverlay(overlay);
        else if (overlay !== null) rest[url] = { ...saved, asking: overlay };
        else if (made) rest[url] = { ...saved, opened: Date.now() };
        else delete rest[url];
        save(OPENING, rest);
        cx.notify();
      }));
    }
  }

  settleOpened() {
    const opening = openingOf(), now = Date.now();
    if (!Object.values(opening).some(opened)) return;
    const local = new Set(this.data().data.feed.filter(card => card.rows.length > 0).flatMap(card => [card.pr, ...card.extra].map(pr => pr.url)));
    const rest = Object.fromEntries(Object.entries(opening).filter(([url, saved]) => !opened(saved) || (!local.has(url) && now - saved.opened < SETTLE)));
    if (Object.keys(rest).length < Object.keys(opening).length) save(OPENING, rest);
  }

  ask(cx) {
    const found = this.search.shown(), local = Object.values(this.pulls.shown()), asked = askable([...local, ...found.mine, ...found.review]);
    if (!asked.length || this.search.pending || this.pulls.pending.size || this.git.pending.size || !this.details.due(Date.now(), asked)) return;
    cx.spawn(this.readied(async () => {
      await this.details.look(batches(asked), shared(DETAILS), this.details.asking, found.me, new Set(found.review.map(pr => pr.url)));
      const shown = this.details.shown();
      if (JSON.stringify(shown) !== JSON.stringify(shared(DETAILS) ?? {})) save(DETAILS, shown);
      this.search.settle(shown);
      if (JSON.stringify(this.search.shown()) !== JSON.stringify(shared(SEARCH) ?? {})) save(SEARCH, this.search.shown());
    }));
  }

  fetchFaces(cx) {
    const found = this.search.shown(), all = [...Object.values(this.pulls.shown()), ...found.mine, ...found.review];
    const later = Object.values(this.details.shown()).flatMap(d => Array.isArray(d?.facts?.reviewers) ? d.facts.reviewers : []);
    const logins = new Set([...all.flatMap(pr => [...pr.reviewers, { name: pr.author }]), ...later].map(loginOf).filter(Boolean));
    for (const login of this.avatars.due(logins, Date.now())) cx.spawn(this.readied(async () => {
      await this.avatars.fetch(login);
      const shown = this.avatars.shown();
      if (JSON.stringify(shown) !== JSON.stringify(shared(AVATARS) ?? {})) save(AVATARS, shown);
    }));
  }

  close() {
    if (this.peeked) closeOverlay(this.peeked);
    this.peeked = null;
    if (this.part === "ask") this.answer(false);
    if (this.part === "list" && !checking() && shared(NEEDS_YOU) != null) setShared(NEEDS_YOU, null);
  }

  answer(yes) {
    if (this.answered) return;
    this.answered = true;
    const { url, overlay } = props() ?? {}, opening = openingOf(), saved = opening[url];
    if (typeof url !== "string" || !Object.hasOwn(opening, url) || saved?.asking !== overlay) return;
    const { asking: _, ...rest } = saved, left = { ...opening };
    if (yes) left[url] = { ...rest, agreed: true };
    else delete left[url];
    save(OPENING, left);
    if (yes) run("glass-sidebar.open");
  }

  reply(yes) {
    if (this.answered) return;
    this.answer(yes);
    closeOverlay(props()?.overlay);
  }

  askKey(e, cx) {
    if (e.key === "escape") this.reply(false);
    else if (e.key === "enter" || e.key === "space") this.reply(this.choice === 1);
    else if (["tab", "left", "right", "up", "down"].includes(e.key)) this.choice = 1 - this.choice;
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  askView(t) {
    const words = question(openingOf()[props()?.url] ?? {});
    const button = (i, id, label, yes) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(this.choice === i ? t.halo ?? t.accent : t.border).bg(t.raised).text_color(t.foreground)
      .cursor_pointer().hover(s => s.bg(t.hover)).role("button").accessibility_label(label)
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.reply(yes); }).child(label);
    return v_flex().id("glass-sidebar-ask").track_focus(this.focus).on_key_down((e, cx) => this.askKey(e, cx))
      .role("alert_dialog").accessibility_label(`${words.title} ${words.warning}`)
      .size_full().min_h(0).p(18).gap(10).rounded(8).bg(t.popover).text_size(13)
      .child(div().id("glass-sidebar-ask-title").text_size(15).font_semibold().text_color(t.foreground).child(words.title))
      .child(div().id("glass-sidebar-ask-pull").truncate().text_color(t.foreground).child(words.pull))
      .child(div().id("glass-sidebar-ask-from").flex_none().text_color(t.muted).child(words.from))
      .child(div().id("glass-sidebar-ask-branch").truncate().text_color(t.muted).child(words.branch))
      .child(div().id("glass-sidebar-ask-warning").flex_1().min_h(0).overflow_y_scrollbar().text_color(t.muted).child(words.warning))
      .child(h_flex().justify_end().gap(8).text_size(12)
        .child(button(0, "glass-sidebar-ask-cancel", "Cancel", false))
        .child(button(1, "glass-sidebar-ask-open", "Open worktree", true)));
  }

  startPicker() {
    this.typed = "";
    this.chosen = null;
    this.folder = undefined;
    this.reason = "";
    this.input = InputState.new({ placeholder: "filter projects" });
    this.input.on("change", (_e, cx) => { this.typed = this.input.value(); this.at = 0; this.scroll.scroll_to_item(0); cx.notify(); });
    this.focus.focus();
    this.input.focus();
  }

  clonesShown() {
    const text = this.typed.trim().toLowerCase(), { ready, all } = this.kept.picked.of(stampOf(CLONES), () => shared(CLONES));
    return { ready, all, shown: all.filter(c => !text || c.name.toLowerCase().includes(text) || c.place.toLowerCase().includes(text)) };
  }

  shutPicker() {
    if (this.shut) return;
    this.shut = true;
    closeOverlay(props()?.overlay);
  }

  pickClone(clone, cx) {
    if (!clone || this.chosen) return;
    [this.chosen, this.folder, this.reason, this.choice] = [clone, undefined, "", 0];
    this.focus.focus();
    cx.spawn(async cx => {
      try { this.folder = await usable(clone); } catch (error) { this.reason = plain(error?.message ?? error, 400); }
      cx.notify();
    });
  }

  runPick(action) {
    if (!this.folder || this.shut) return;
    openWorktree(action, { folder: this.folder, machine: null });
    this.shutPicker();
  }

  pickerKey(e, cx) {
    const { shown } = this.clonesShown(), n = shown.length;
    if (e.key === "escape") this.shutPicker();
    else if (this.chosen) {
      if (["tab", "left", "right", "up", "down"].includes(e.key)) this.choice = 1 - this.choice;
      else if (e.key === "enter" || e.key === "space") this.runPick(["open", "new"][this.choice]);
      else return;
    } else if ((e.key === "down" || e.key === "up") && n) {
      this.at = (Math.min(this.at, n - 1) + (e.key === "down" ? 1 : n - 1)) % n;
      this.scroll.scroll_to_item(this.at);
    } else if (e.key === "enter") this.pickClone(shown[Math.min(this.at, n - 1)], cx);
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  pickerView(t) {
    const root = v_flex().id("glass-sidebar-clones").track_focus(this.focus).on_key_down((e, cx) => this.pickerKey(e, cx))
      .on_mouse_down_out(() => this.shutPicker())
      .role("dialog").size_full().min_h(0).p(16).gap(10).rounded(8).bg(t.popover).text_size(13);
    if (this.chosen) return root.accessibility_label(`Worktrees of ${this.chosen.name}, ${this.chosen.place}`).child(this.chosenView(t));
    const { ready, all, shown } = this.clonesShown(), at = Math.min(this.at, shown.length - 1);
    const empty = !ready ? "Glass is still looking for the clones on this computer. Try again in a minute." : !all.length ? "Glass found no clones on this computer." : shown.length ? null : "No clone matches.";
    const row = (c, i) => v_flex().id(`clone-${i}`).flex_none().h(44).px(10).justify_center().rounded(7).cursor_pointer()
      .role("list_box_option").accessibility_label(`${c.name}, ${c.place}`)
      .when(i === at, el => el.bg(t.selected).aria_active_descendant()).when(i !== at, el => el.hover(s => s.bg(t.hover)))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.pickClone(c, cx); cx.notify(); })
      .child(div().id(`clone-${i}-name`).truncate().text_color(t.foreground).child(c.name))
      .child(div().id(`clone-${i}-place`).truncate().text_size(11.5).text_color(t.dim).child(c.place));
    return root.accessibility_label("Choose a project for a worktree")
      .child(div().id("glass-sidebar-clones-title").font_semibold().text_color(t.foreground).child("Choose a project"))
      .when(all.length > 0, el => el.child(Input.new(this.input).h(32).px(10).items_center().rounded(6).border(1).border_color(t.input).bg(t.background).text_color(t.foreground)))
      .when(Boolean(empty), el => el.child(div().id("glass-sidebar-clones-empty").text_color(t.muted).child(empty)))
      .child(v_flex().id("glass-sidebar-clones-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).role("list_box").accessibility_label("Projects")
        .children(shown.map(row)));
  }

  chosenView(t) {
    const c = this.chosen;
    const button = (i, action, label) => h_flex().id(`glass-sidebar-clones-${action}`).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(this.choice === i ? t.halo ?? t.accent : t.border).bg(t.raised).text_color(t.foreground)
      .cursor_pointer().hover(s => s.bg(t.hover)).role("button").accessibility_label(`${label} of ${c.name}`)
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.runPick(action); });
    return v_flex().size_full().gap(10)
      .child(div().id("glass-sidebar-clones-title").font_semibold().text_color(t.foreground).child(c.name))
      .child(div().id("glass-sidebar-clones-place").truncate().text_color(t.muted).child(c.place))
      .when(this.folder === undefined && !this.reason, el => el.child(div().text_color(t.muted).child("\u2026")))
      .when(Boolean(this.reason), el => el.child(div().id("glass-sidebar-clones-reason").text_color(t.blocked).child(this.reason)))
      .child(div().flex_1())
      .when(Boolean(this.folder), el => el.child(h_flex().justify_end().gap(8).text_size(12)
        .child(button(0, "open", "Open worktree").child("Open worktree"))
        .child(button(1, "new", "New worktree").child("New worktree"))));
  }

  takes(command) {
    return command === "focus" || (command === REACH && this.part === "list");
  }

  key(e, cx) {
    const m = e.modifiers ?? {};
    if (m.control || m.alt || m.platform || m.function) return;
    if (this.menu) return this.menuKey(e, cx);
    const vertical = this.part !== "top", here = this.stops[this.at];
    const forward = vertical ? "down" : "right", back = vertical ? "up" : "left";
    const next = by => this.stops[this.at + by] ? this.at + by : null;
    if ((e.key === "enter" || e.key === "space") && here) here.act(cx);
    else if (e.key === "escape") run("pane.go", { direction: "right" });
    else if (e.key === forward && next(1) !== null) this.at = next(1);
    else if (e.key === back && next(-1) !== null) this.at = next(-1);
    else if (e.key === back && this.part === "list") run("pane.go", { direction: "up" });
    else if (!vertical && e.key === "down") run("pane.go", { direction: "down" });
    else if (vertical && (e.key === "left" || e.key === "right") && here?.fold) here.fold(e.key === "right");
    else return;
    this.reveal = this.stops[this.at]?.child;
    cx.stop_propagation();
    cx.notify();
  }

  menuKey(e, cx) {
    const worktree = this.menu === "worktree", list = worktree ? this.actions : this.options, last = list.length - 1;
    if (e.key === "down") this.pick = Math.min(this.pick + 1, last);
    else if (e.key === "up") this.pick = Math.max(this.pick - 1, 0);
    else if (e.key === "enter" || e.key === "space") worktree ? this.chooseAction(list[this.pick], cx) : this.choose(list[this.pick]);
    else if (e.key === "escape") this.menu = false;
    else return;
    if (this.menu === "project") this.menuScroll.scroll_to_item(this.pick);
    cx.stop_propagation();
    cx.notify();
  }

  openMenu(project) {
    this.menu = "project";
    this.pick = Math.max(0, this.options.findIndex(o => o.name === project));
  }

  choose(option) {
    if (option) setProject(option.name);
    this.menu = false;
  }

  shutBy(menu) {
    return this.shutMenu === menu && Date.now() - this.shutAt < SHUT_GRACE;
  }

  shutOut(menu) {
    return (_e, cx) => {
      this.menu = false;
      this.shutAt = Date.now();
      this.shutMenu = menu;
      cx?.notify();
    };
  }

  current(data, where) {
    const project = projectOf();
    const rows = data.rows.filter(r => r.checkout && where.has(r.pane) && (project === null ? r.selected : r.checkout.name === project));
    const row = rows.find(r => r.selected) ?? rows.find(r => r.checkout.main) ?? rows[0];
    if (row) return { name: plain(row.checkout.name, 120), machine: row.machine === null ? null : plain(row.machine, 60), where: { space: row.space, folder: where.get(row.pane).cwd } };
    const away = project === null ? null : data.feed.find(card => card.url && card.name === project && card.clones?.length);
    return away ? { name: plain(project, 120), machine: null, clone: away.clones[0] } : null;
  }

  worktreeStop(here) {
    return { id: WORKTREE_BUTTON, act: () => {
      if (this.menu === "worktree") this.menu = false;
      else if (!here) pickProject();
      else [this.menu, this.pick] = ["worktree", 0];
    } };
  }

  chooseAction(action, cx) {
    this.menu = false;
    if (!action) return;
    if (action.key === "other") return pickProject();
    const here = this.here;
    if (!here) return pickProject();
    if (here.where) return openWorktree(action.key, here.where);
    cx.spawn(async () => {
      try {
        openWorktree(action.key, { folder: await usable(here.clone), machine: null });
      } catch (error) {
        notify({ title: `Could not use ${here.name} for a worktree`, body: plain(error?.message ?? error, 400), level: "error" });
      }
    });
  }

  keyed(el) {
    return el.on_key_down((e, cx) => this.key(e, cx))
      .child(div().id(`glass-sidebar-keys-${this.part}`).absolute().size(0).when(this.holder() === null, el => el.track_focus(this.focus)));
  }

  holder() {
    return this.focus.is_focused() ? this.stops[this.at]?.id ?? null : null;
  }

  settle(stops) {
    const before = this.stops[this.at]?.id;
    this.stops = stops;
    const kept = stops.findIndex(s => s.id === before);
    this.at = kept >= 0 ? kept : Math.min(this.at, Math.max(0, stops.length - 1));
    if (this.menu && !stops.some(s => s.id === (this.menu === "worktree" ? WORKTREE_BUTTON : PROJECT_PILL))) this.menu = false;
  }

  link(el, url) {
    return !url ? el : el.cursor_pointer().role("link").on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(url); });
  }

  pressable(t, id, face, radius, label, act, ring = HALO) {
    return halo(div().id(id).flex_none(), this.holder() === id, radius, t, this.focus, ring).child(face)
      .cursor_pointer().role("button").accessibility_label(label)
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); act(cx); });
  }

  usage(t, rings, id, face, ring, outline) {
    return this.pressable(t, id, face.children(rings.map((a, i) => usageRing(t, a, 28, `${ring}${i}`))), 10, usageLabel(rings), openUsage, outline);
  }

  title(id, text) {
    return div().id(`${id}-title`).min_w(0).truncate().child(text);
  }

  controls(open) {
    const machine = spaces().find(s => s.active)?.machine ?? null;
    const { app, mode } = updates();
    const update = Boolean(app.ready || (app.available && !(mode === "auto" && app.downloading)));
    return [
      { id: "glass-sidebar-toggle", icon: glyph("sidebar", 15), label: open ? "Collapse sidebar" : "Expand sidebar", act: open ? collapse : () => expand(layout()) },
      { id: "glass-sidebar-palette", icon: svg("mods/glass-sidebar/command.svg").size(15).flex_none(), label: "Command palette", act: () => run("app.palette") },
      { id: "glass-sidebar-settings", icon: glyph("settings", 15), label: update ? "Settings, update ready" : "Settings", act: () => run("app.settings"), dot: update },
      { id: "glass-sidebar-computer", icon: glyph(machine ? "server" : "monitor", 15), label: `Computer: ${machine ?? HERE}`, act: openMachines },
    ];
  }

  pill(t, controls) {
    return h_flex().id(`glass-sidebar-pill-${this.part}`).flex_none().p(PILL.pad).gap(HALO).items_center()
      .rounded(17).bg(t.raised).border_1().border_color(t.border).shadow_sm()
      .children(controls.map(c => this.pressable(t, c.id, div().relative().h(28).w(PILL.button).flex().items_center().justify_center().rounded(14)
        .text_color(t.foreground).hover(s => s.bg(t.hover)).child(c.icon)
        .when(Boolean(c.dot), el => el.child(div().absolute().top(4).right(5).size(5).rounded_full().bg(t.accent))), 14, c.label, c.act)));
  }

  top(t, keyboard = true) {
    const root = layout();
    const controls = this.controls(!collapsed(root));
    const row = h_flex().id("glass-sidebar-top").relative().size_full().pl(rowStart(root)).pr(EDGE).items_center().justify_end();
    if (!keyboard) return row.child(this.pill(t, controls));
    this.settle(controls);
    return this.keyed(row).child(this.pill(t, controls));
  }

  heading(t, id, key, title, n, shut, urgent = false) {
    const face = h_flex().px(6).py(3).gap(6).rounded(7).items_center().text_size(11).font_semibold().hover(s => s.bg(t.hover))
      .text_color(urgent ? t.blocked : t.foreground)
      .child(glyph(shut ? "chevron-right" : "chevron-down", 11).text_color(t.foreground))
      .child(title)
      .child(countPill(t, n));
    return div().id(`fold-${id}`).flex_none().pt(7).ml(-6).child(this.pressable(t, id, face, 7, `${title}, ${n}, ${foldWords(shut)}`, this.headingStop(id, key, shut).act));
  }

  headingStop(id, key, shut) {
    const set = folded => {
      this.after = { key: id, folded };
      setFolded(key, folded);
    };
    return { id, act: () => set(!shut), fold: want => { if (want === shut) set(!want); } };
  }

  timeOf(r, now) {
    return r.since ? age(now - r.since) : null;
  }

  checkoutMark(t, main) {
    if (main === false) return glyph("git-branch", 10).text_color(t.dim);
    return h_flex().w(10).flex_none().justify_center().child(div().size(5).rounded_full().bg(t.dim));
  }

  paneRow(t, r) {
    const id = `row-${r.pane}`;
    const face = h_flex().ml(18).gap(8).px(8).py(4).rounded(7).items_center()
      .when(r.selected, el => el.bg(t.selected)).when(!r.selected, el => el.hover(s => s.bg(t.hover)))
      .child(programIcon(t, r, 13))
      .child(this.title(id, r.title).flex_1().text_size(12).text_color(t.foreground));
    return this.pressable(t, id, face, 7, rowLabel(r), () => showPane(r));
  }

  chevron(t, line, open) {
    return line.rows.length ? glyph(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim) : div().w(11).flex_none();
  }

  cardHead(t, card, color) {
    return h_flex().id(`repo-${card.key}`).gap(8).px(8).py(4).items_center()
      .child(projectMark(t, card, color, 18))
      .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().text_color(t.foreground).child(card.name))
      .when(Boolean(this.machineOf(card)), el => el.child(this.machineTag(t, `repo-${card.key}`, card)));
  }

  lineRow(t, card, line, open, color) {
    const id = `line-${line.id}`, name = !card.repo ? card.name : line.main === null ? card.project : [otherRepo(card, line), branchName(line)].filter(Boolean).join(" · ");
    const face = h_flex().gap(7).px(6).py(4).rounded(7).items_center().hover(s => s.bg(t.hover))
      .child(this.chevron(t, line, open))
      .child(card.repo && line.main !== null ? this.checkoutMark(t, line.main) : projectMark(t, card.repo ? { name: card.project } : card, color, 18))
      .child(this.title(id, name).flex_1().text_size(12).when(line.main !== false, el => el.font_semibold()).text_color(t.foreground))
      .when(!card.repo && Boolean(this.machineOf(card)), el => el.child(this.machineTag(t, id, card)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(line.count));
    return this.pressable(t, id, face, 7, lineLabel(card, line, open, this.machineOf(card)), this.lineStop(line, open).act);
  }

  lineStop(line, unfolded) {
    if (!line.rows.length) return { act: () => run("space.select", { id: line.space }), fold: null };
    return { act: () => toggleProject(line.id), fold: want => { if (want !== unfolded) toggleProject(line.id); } };
  }

  cardStop(card, open) {
    const lines = card.lines.filter(l => l.rows.length), unfolded = lines.some(l => isOpen(l, open));
    if (!lines.length) return { unfolded, act: () => run("space.select", { id: card.space }), fold: null };
    const ids = lines.map(l => l.id);
    return { unfolded, act: () => setOpen(ids, !unfolded), fold: want => { if (want !== unfolded) setOpen(ids, want); } };
  }

  segment(t, card, key, el, first, last) {
    return div().id(`seg-${key}`).flex_none().px(4).bg(cardGround(t, card)).border_x_1().border_color(t.border)
      .when(first, el => el.mt(4).pt(4).rounded_t(12).border_t_1()).when(!first, el => el.mt(-GAP))
      .when(last, el => el.pb(4).rounded_b(12).border_b_1()).child(el);
  }

  placeRow(t, card, id) {
    const main = card.url ? (card.branch ? false : null) : card.main, end = card.pr ? authorFace(t, card.pr, `${id}-author`) : null;
    return h_flex().id(`${id}-branch`).gap(5).items_center().text_size(11).text_color(t.dim)
      .child(div().min_w(0).max_w(110).truncate().font_medium().child(card.name))
      .when(main !== null, el => el.child(h_flex().id(`${id}-checkout`).flex_1().min_w(10).gap(5).items_center()
        .child(this.checkoutMark(t, main))
        .child(div().flex_1().min_w(0).truncate().child(card.branch ?? (card.lead?.detached ? "detached" : "")))))
      .when(Boolean(this.machineOf(card)), el => el.when(card.main === null, el => el.child(div().flex_1())).child(this.machineTag(t, id, card)))
      .when(Boolean(end), el => el.when(main === null, el => el.child(div().flex_1())).child(end));
  }

  pullRow(t, card, id, checks, width) {
    const pr = card.pr, issue = pr.issue;
    const marks = [checks, stacked(pr) && pullMark(t, "stacked", stackWords(pr), `${id}-stacked`, stackTip(pr)),
      pr.conflicts === true && pullMark(t, "conflicts", CONFLICTS, `${id}-conflicts`, conflictsTip(pr, card.merge)),
      pr.threads > 0 && pullMark(t, "threads", threadWords(pr), `${id}-threads`, threadsTip(pr))].filter(Boolean);
    const lead = [this.link(prPill(t, pr, `${id}-pr`, card.extra.length).tooltip(prTip(pr, card.extra)), pr.url),
      issue && issueCard(t, issue, `${id}-issue`, this.link(issueBadge(t, issue, `${id}-issue`), issue.url), width - ROW_INSET - pillWidth(pr, card.extra.length) - PULL_GAP), ...marks].filter(Boolean);
    const room = width - ROW_INSET - pillWidth(pr, card.extra.length) - (issue ? issueWidth(issue) : 0) - marks.length * MARK_WIDTH;
    const gap = facesFit(pr.reviewers.length, room - (lead.length + 1) * PULL_GAP) ? PULL_GAP : TIGHT_GAP;
    const faces = reviewerFaces(t, pr, id, room - (lead.length + 1) * gap);
    return h_flex().id(`${id}-pull`).gap(gap).items_center().text_size(11)
      .children(lead)
      .child(div().flex_1())
      .when(Boolean(faces), el => el.child(faces));
  }

  titleRow(t, card, id, text, time, lead, tail) {
    const mark = statusMark(t, card.status);
    return h_flex().gap(6).items_center()
      .when(Boolean(lead), el => el.child(lead))
      .child(this.title(id, text).flex_1().text_size(12.5).font_medium().text_color(t.foreground))
      .when(Boolean(time), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(time)))
      .when(Boolean(mark), el => el.child(tipped(`${id}-status`, STATUS[card.status], STATUS_TIP[card.status], mark)))
      .when(Boolean(tail), el => el.child(tail));
  }

  framed(t, card, id, body) {
    const face = div().px(CARD_PAD).py(6).rounded(10).bg(cardGround(t, card)).border_1().border_color(t.border).child(body);
    return this.pressable(t, id, face, 10, cardLabel(card, this.machineOf(card)), this.act(card));
  }

  leaveMark(t, card, at, size) {
    if (card.opening) return openingMark(t, at("opening"), size);
    return worktreeable(card) ? null : awayMark(t, at("away"), size);
  }

  agentMark(t, card, id) {
    const r = agentOf(card), words = agentWords(r);
    return r && tipped(`${id}-session`, words, upper(words), programIcon(t, r, 14));
  }

  prCard(t, card, now, width) {
    const id = `card-${card.key}`, pr = card.pr;
    const shown = shownChecks(pr), checks = checksWords(shown) && checksMark(t, shown, `${id}-checks`, checksTip(pr, shown));
    const waited = waitedOf(card), title = card.url
      ? this.titleRow(t, card, id, pr.title, waited === null ? null : age(now - waited), null, this.leaveMark(t, card, kind => `${id}-${kind}`, 12))
      : this.titleRow(t, card, id, pr.title, card.activity ? age(now - card.activity) : null, card.opening ? openingMark(t, `${id}-opening`, 14) : this.agentMark(t, card, id));
    const body = v_flex().gap(4)
      .child(title)
      .child(this.placeRow(t, card, id))
      .child(this.pullRow(t, card, id, checks, width));
    return this.framed(t, card, id, body);
  }

  agentCard(t, card, now) {
    const id = `card-${card.key}`, r = card.lead;
    const body = v_flex().gap(4)
      .child(this.titleRow(t, card, id, r.title, this.timeOf(r, now), this.agentMark(t, card, id) ?? programIcon(t, r, 14)))
      .child(this.placeRow(t, card, id));
    return this.framed(t, card, id, body);
  }

  chips(t, counts, filter) {
    const id = "glass-sidebar-filter";
    const chip = name => div().id(`filter-${name}`).flex_none().flex().items_center().h(22).px(9).rounded(11).text_size(12).cursor_pointer()
      .role("radio_button").aria_selected(name === filter).accessibility_label(`${CHIP[name]}, ${counts[name]}`)
      .when(name === filter, el => el.bg(t.background).font_semibold().text_color(t.foreground))
      .when(name !== filter, el => el.font_medium().text_color(t.foreground).hover(s => s.bg(t.selected)))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); setFilter(name); })
      .child(CHIP[name]);
    return halo(div().id(id).flex_none(), this.holder() === id, 13, t, this.focus)
      .role("radio_group").accessibility_label(`Filter, showing ${CHIP[filter]}, ${counts[filter]}`)
      .child(h_flex().p(2).gap(2).rounded(13).bg(t.hover).children(FILTERS.map(chip)));
  }

  projectPill(t, project, colors) {
    const chosen = project === null ? null : this.options.find(o => o.name === project);
    const face = h_flex().id(`${PROJECT_PILL}-face`).min_w(0).h(22).px(8).gap(5).rounded(11).items_center().text_size(12).font_medium().text_color(t.foreground).cursor_pointer()
      .when(this.menu === "project", el => el.bg(t.selected)).when(this.menu !== "project", el => el.hover(s => s.bg(t.selected)))
      .child(chosen ? projectMark(t, chosen, colors[chosen.space], 14) : glyph("folder", 13))
      .when(Boolean(chosen), el => el.child(this.title(PROJECT_PILL, project)))
      .child(glyph("chevron-down", 10).text_color(t.foreground));
    return halo(div().id(PROJECT_PILL).min_w(0), this.holder() === PROJECT_PILL, 11, t, this.focus, INNER)
      .cursor_pointer().role("button").accessibility_label(`Project, ${project ?? ALL_PROJECTS.toLowerCase()}, ${this.menu === "project" ? "expanded" : "collapsed"}`)
      .on_mouse_down("left", stop).on_click((_e, cx) => {
        cx.stop_propagation();
        if (this.menu === "project") this.menu = false;
        else if (!this.shutBy("project")) this.openMenu(project);
        cx.notify();
      })
      .child(Popup.new(`${PROJECT_PILL}-anchor`, face).anchor("top_right").when(this.menu === "project", el => el.content(this.projectMenu(t, project, colors))));
  }

  projectMenu(t, project, colors) {
    const option = (o, i) => {
      const id = `project-${i}`, on = o.name === project;
      return h_flex().id(id).h(28).px(8).gap(8).rounded(7).items_center().text_size(12).text_color(t.foreground).cursor_pointer()
        .role("list_box_option").aria_selected(on).accessibility_label(o.name ?? ALL_PROJECTS)
        .when(i === this.pick, el => el.bg(t.selected).aria_active_descendant()).when(i !== this.pick, el => el.hover(s => s.bg(t.hover)))
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.choose(o); cx.notify(); })
        .child(o.name === null ? glyph("folder", 14) : projectMark(t, o, colors[o.space], 14))
        .child(this.title(id, o.name ?? ALL_PROJECTS).flex_1().when(on, el => el.font_semibold()))
        .when(on, el => el.child(glyph("check", 12)));
    };
    return v_flex().id(`${PROJECT_PILL}-menu`).w(220).max_h(320).mt(4).p(4).rounded(12).bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .role("list_box").accessibility_label("Projects")
      .on_mouse_down("left", stop)
      .on_mouse_down_out(this.shutOut("project"))
      .child(v_flex().id(`${PROJECT_PILL}-options`).min_h(0).overflow_y_scrollbar().track_scroll(this.menuScroll).children(this.options.map(option)));
  }

  filters(t, data, colors, where) {
    const filter = filterOf(), project = projectOf(), full = Boolean(data.feed.length || data.agents.length || project !== null);
    this.options = [{ name: null, space: null }, ...this.projectsOf(data, project)];
    this.here = this.current(data, where);
    if (this.menu === "worktree" && !this.here) this.menu = false;
    this.actions = ACTIONS.map(a => ({ ...a, words: a.key === "other" ? "Other project" : `${a.label} of ${this.here?.name}` }));
    const counts = full ? this.counts(data, project) : null;
    const draw = () => h_flex().id("glass-sidebar-filters").flex_none().flex_wrap().px(10).gap(6).items_center().justify_between()
      .when(full, el => el.child(this.chips(t, counts, filter)))
      .child(h_flex().id("glass-sidebar-filters-end").min_w(0).ml_auto().p(INNER).gap(2 * INNER).rounded(13).bg(t.hover).items_center()
        .when(full, el => el.child(this.projectPill(t, project, colors)))
        .child(this.worktreeButton(t)));
    return { draw, stops: [...(full ? [this.filterStop(filter), this.projectStop(project)] : []), this.worktreeStop(this.here)] };
  }

  projectStop(project) {
    return { id: PROJECT_PILL, act: () => { if (this.menu === "project") this.menu = false; else this.openMenu(project); } };
  }

  worktreeButton(t) {
    const here = this.here, open = this.menu === "worktree";
    const face = h_flex().id(`${WORKTREE_BUTTON}-face`).h(22).w(26).rounded(11).items_center().justify_center().text_color(t.foreground).cursor_pointer()
      .when(open, el => el.bg(t.selected)).when(!open, el => el.hover(s => s.bg(t.selected)))
      .child(glyph("git-branch", 13));
    return halo(div().id(WORKTREE_BUTTON).flex_none(), this.holder() === WORKTREE_BUTTON, 11, t, this.focus, INNER)
      .cursor_pointer().role("button").accessibility_label(here ? `Worktrees of ${here.name}, ${open ? "expanded" : "collapsed"}` : "Worktrees, choose a project")
      .on_mouse_down("left", stop).on_click((_e, cx) => {
        cx.stop_propagation();
        if (this.menu === "worktree" || !this.shutBy("worktree")) this.worktreeStop(here).act(cx);
        cx.notify();
      })
      .child(Popup.new(`${WORKTREE_BUTTON}-anchor`, face).anchor("top_right").when(open && Boolean(here), el => el.content(this.worktreeMenu(t, here))));
  }

  worktreeMenu(t, here) {
    const option = (o, i) => {
      const id = `worktree-${o.key}`;
      return h_flex().id(id).h(28).px(8).gap(8).rounded(7).items_center().text_size(12).text_color(t.foreground).cursor_pointer()
        .role("menu_item").accessibility_label(o.words)
        .when(i === this.pick, el => el.bg(t.selected).aria_active_descendant()).when(i !== this.pick, el => el.hover(s => s.bg(t.hover)))
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); this.chooseAction(o, cx); cx.notify(); })
        .child(glyph(o.icon, 14))
        .child(this.title(id, o.label).flex_1());
    };
    return v_flex().id(`${WORKTREE_BUTTON}-menu`).w(220).mt(4).p(4).rounded(12).bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .role("menu").accessibility_label(`Worktrees of ${here.name}`)
      .on_mouse_down("left", stop)
      .on_mouse_down_out(this.shutOut("worktree"))
      .child(div().id(`${WORKTREE_BUTTON}-project`).px(8).py(4).truncate().text_size(11).font_semibold().text_color(t.muted).child(here.machine ? `${here.name} \u00b7 ${here.machine}` : here.name))
      .children(this.actions.map(option));
  }

  moreRow(t, { kind, shown, total }, state) {
    const id = `feed-more-${kind}`, words = `${CHIP[kind]}: ${shown} of ${total}, ${MORE_WORDS[state] ?? `load ${Math.min(CAP, total - shown)} more`}`;
    const face = h_flex().gap(6).px(8).py(2).rounded(7).items_center().text_size(11).text_color(t.muted).hover(s => s.bg(t.hover))
      .when(state === "loading", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)))
      .child(div().id(`${id}-words`).min_w(0).truncate().child(words));
    return this.pressable(t, id, face, 7, words, this.moreStop(kind).act);
  }

  moreStop(kind) {
    return { id: `feed-more-${kind}`, act: () => { const asked = moreOf(shared(MORE)); if (asked[kind] !== "loading") setShared(MORE, { ...asked, [kind]: "loading" }); } };
  }

  filterStop(filter) {
    return { id: "glass-sidebar-filter", act: () => setFilter(FILTERS[(FILTERS.indexOf(filter) + 1) % FILTERS.length]), fold: right => setFilter(step(filter, right ? 1 : -1)) };
  }

  entries(t, data, colors) {
    const open = openProjects(), now = Date.now(), width = openWidth(layout()), out = [];
    const add = (key, shape, draw, stops = [], more = {}) => out.push({ key, shape, draw, stops, ...more });
    const filter = filterOf(), project = projectOf(), { sections, away } = this.arranged(data, filter, project);
    const folds = foldedSections();
    const section = (key, id, title, n, urgent = false) => {
      const shut = folds.has(key);
      add(id, "heading", () => this.heading(t, id, key, title, n, shut, urgent), [this.headingStop(id, key, shut)], { heading: true, shut, section: key });
      return !shut;
    };
    const place = section => card => {
      const id = `card-${card.key}`;
      add(id, card.pr ? "pr" : "agent", () => card.pr ? this.prCard(t, card, now, width) : this.agentCard(t, card, now), [{ id, act: this.act(card) }], { halo: id, held: heldOf(card), section });
    };
    const asked = moreOf(shared(MORE)), mores = data.more.filter(m => filter === "all" || m.kind === filter), reviewed = sections.some(s => s.status === "review");
    const loadMore = (kind, extra = {}) => mores.filter(m => m.kind === kind).forEach(more => add(`feed-more-${kind}`, "more", () => this.moreRow(t, more, asked[kind]), [this.moreStop(kind)], { halo: `feed-more-${kind}`, ...extra }));
    for (const { status, cards } of sections) if (section(status, `section-${status}`, HEADING[status], cards.length, status === "blocked")) {
      cards.forEach(place(status));
      if (status === "review") loadMore("review", { section: "review" });
    }
    if (!away.length || section("away", "away", AWAY_HEADING, away.length)) {
      away.forEach(place("away"));
      loadMore("mine");
    }
    if (!reviewed) loadMore("review");
    const others = this.others(data, project);
    if (others.length && !section("others", "others", "Other panes", others.reduce((n, c) => n + c.rows.length, 0))) return out;
    for (const card of others) {
      const color = colors[card.space], parts = [];
      const part = (key, kind, draw, stop) => parts.push({ key, kind, draw, stop });
      if (card.repo) part(`repo-${card.key}`, "head", () => this.cardHead(t, card, color));
      for (const line of card.lines) {
        const unfolded = isOpen(line, open);
        part(`line-${line.id}`, "line", () => this.lineRow(t, card, line, unfolded, card.repo && line.main === null ? colors[line.space] : color), { id: `line-${line.id}`, ...this.lineStop(line, unfolded) });
        if (unfolded) for (const r of line.rows) part(`row-${r.pane}`, "row", () => this.paneRow(t, r), { id: `row-${r.pane}`, act: () => showPane(r) });
      }
      parts.forEach((p, i) => {
        const first = i === 0, last = i === parts.length - 1;
        add(p.key, `${p.kind}:${first ? "first" : ""}:${last ? "last" : ""}`, () => this.segment(t, card, p.key, p.draw(), first, last), p.stop ? [p.stop] : [], { top: first ? 4 : -GAP, held: heldOf(card), section: "others", card: card.key });
      });
    }
    return out;
  }

  data() {
    const all = spaces(), ps = livePanes();
    const { colors, changed } = spaceColors(all);
    if (changed && this.part === "list" && !checking()) setShared(COLORS, colors);
    const { prOf, away, clones, merges, branches, stamps } = this.saved(), live = machines(), crew = agents(), ignoring = ignoresIn(layout());
    const sig = JSON.stringify([all, ps, crew, live, this.git.version, this.trees.version, stamps, ignoring]);
    if (this.feedFor?.sig !== sig) {
      const where = places(all, ps);
      const checkoutOf = p => where.has(p.pane) ? this.git.at(where.get(p.pane).key) : null;
      const data = gather({ panes: ps, spaces: all, agents: crew, checkoutOf, pullOf: prOf, treesOf: repo => this.trees.of(repo), away, ignores: ignoresOf(ignoring) });
      const local = localOf(data.checkouts), opening = openingOf();
      for (const card of data.feed) {
        if (card.url) card.homes = this.matches.homes(card.pr.fork ? [card.repo, card.pr.head] : card.repo, local, clones);
        if (card.url) card.clones = named(card.homes);
        if (card.url) card.local = branchHere(card.pr, card.repo, card.homes, branches);
        card.opening = holds(card, opening) && !asking(opening[card.pr.url]);
        card.merge = mergeFor(merges, card.pr);
      }
      this.gathered++;
      this.feedFor = { sig, data, where, many: live.filter(m => m.layout !== "unavailable").length > 1 };
    }
    const { data, where, many } = this.feedFor;
    this.many = many;
    return { data, colors, where };
  }

  per(data, key, make) {
    if (this.sorted?.data !== data) this.sorted = { data, by: new Map() };
    const by = this.sorted.by;
    if (!by.has(key)) {
      const made = make();
      this.grouped++;
      by.set(key, made);
    }
    return by.get(key);
  }

  arranged(data, filter, project) {
    return this.per(data, JSON.stringify(["arrange", filter, project]), () => arrange(data, filter, project));
  }

  projectsOf(data, project) {
    return this.per(data, JSON.stringify(["projects", project]), () => projects(data, project));
  }

  others(data, project) {
    return this.per(data, JSON.stringify(["others", project]), () => inProject(data.cards, project));
  }

  counts(data, project) {
    return this.per(data, JSON.stringify(["counts", project]), () => {
      const shown = inProject([...data.feed, ...data.agents], project);
      return { all: shown.length, mine: filtered(shown, "mine").length, review: filtered(shown, "review").length };
    });
  }

  released() {
    return window()?.visible !== false && this.heldKeys() !== this.heldFor;
  }

  heldKeys(now = Date.now()) {
    const pulls = this.kept.pulls.of(stampOf(PULLS), () => shared(PULLS)), search = this.kept.search.of(stampOf(SEARCH), () => shared(SEARCH));
    const all = [...Object.entries(pulls.raw && typeof pulls.raw === "object" ? pulls.raw : {}), ...[...search.mine, ...search.review].map(pr => [pr.url, pr])];
    return all.filter(([, pr]) => holdsAt(pr, now)).map(([key]) => key).join("\n");
  }

  saved() {
    const all = shared(STAMPS), at = key => stampOf(key, all), now = Date.now(), held = this.heldNow = this.heldKeys(now);
    const looks = this.kept.looks.of(`${at(AVATARS)}:${at(DETAILS)}`, () => [shared(AVATARS), shared(DETAILS)]), pulls = this.kept.pulls.of(at(PULLS), () => shared(PULLS)), search = this.kept.search.of(at(SEARCH), () => shared(SEARCH));
    if (this.ownPulls?.looks !== looks || this.ownPulls.pulls !== pulls || this.ownPulls.search !== search || this.ownPulls.held !== held) {
      this.ownPulls = { looks, pulls, search, held, by: new Map() };
      this.same.own.turn();
    }
    if (this.foundPulls?.looks !== looks || this.foundPulls.search !== search || this.foundPulls.held !== held) this.foundPulls = { looks, search, held, found: { ...search, mine: search.mine.map(pr => this.dress(pr, looks, false, now)), review: search.review.map(pr => this.dress(pr, looks, false, now)) } };
    const by = this.ownPulls.by, prOf = (repo, branch) => {
      const key = headKey(repo, branch);
      if (!by.has(key)) by.set(key, this.dress(this.same.own.of(key, withConflicts(pullOf(pulls.raw, repo, branch), [...search.mine, ...search.review])), looks, true, now));
      return by.get(key);
    };
    return { prOf, away: this.foundPulls.found, clones: this.kept.clones.of(at(CLONES), () => shared(CLONES)), merges: this.kept.merges.of(at(MERGES), () => shared(MERGES)), branches: this.kept.held.of(at(BRANCHES), () => shared(BRANCHES)), stamps: [...[AVATARS, DETAILS, PULLS, SEARCH, CLONES, OPENING, MERGES, BRANCHES].map(at), held] };
  }

  samePulls(found) {
    this.same.search.turn();
    const same = pr => this.same.search.of(pr.url, pr);
    return { ...found, mine: found.mine.map(same), review: found.review.map(same) };
  }

  sameDetails(details) {
    if (!details || typeof details !== "object" || Array.isArray(details)) return details;
    this.same.details.turn();
    return Object.fromEntries(Object.entries(details).map(([url, seen]) => [url, this.same.details.of(url, seen)]));
  }

  dress(pr, { faces, details }, branch, now = Date.now()) {
    if (!pr) return pr;
    const worn = this.worn[branch ? "own" : "found"], last = worn.get(pr), held = holdsAt(pr, now);
    const raw = details && typeof details === "object" && typeof pr.url === "string" && Object.hasOwn(details, pr.url) ? details[pr.url] : undefined;
    if (last && last.raw === raw && last.held === held && last.faces.every(([who, face]) => avatarOf(faces, who) === face)) return last.value;
    this.dressed++;
    const { facts, linked, asked, ...seen } = detailOf(details, pr.url), known = branch ? heldConflicts(withFacts(pr, facts, holding(pr, facts, asked, now)), now) : withDetails(pr, facts, now);
    const author = { name: pr.author }, value = { ...known, ...seen, issue: withIssue(known.issue, linked), authorAvatar: avatarOf(faces, author), reviewers: known.reviewers.map(r => ({ ...r, avatar: avatarOf(faces, r), addressed: addressedBy(seen.addressed, r) })) };
    worn.set(pr, { raw, held, faces: [author, ...known.reviewers].map(who => [who, avatarOf(faces, who)]), value });
    return value;
  }

  order(data, folds = new Set()) {
    const cards = this.arranged(data, "all", null).sections.find(s => s.status === "blocked")?.cards ?? [];
    const waiting = [...new Set(cards.flatMap(c => [c.lead, ...c.rows].filter(r => r?.status === "blocked").map(r => r.pane)))];
    if (!checking() && JSON.stringify(waiting) !== JSON.stringify(shared(NEEDS_YOU) ?? [])) setShared(NEEDS_YOU, waiting);
    const addresses = this.per(data, JSON.stringify(["order", [...folds]]), () => {
      const groups = [...this.arranged(data, "all", null).sections.map(s => [s.status, s.cards.flatMap(c => c.rows)]), ["others", data.cards.flatMap(c => c.rows)]];
      const shown = [...groups.filter(([key]) => !folds.has(key)), ...groups.filter(([key]) => folds.has(key))].flatMap(([, rows]) => rows);
      const address = new Map(agents().map(a => [a.pane, a.address]));
      return shown.map(r => address.get(r.pane)).filter(Boolean);
    });
    const key = addresses.join(" ");
    if (key === this.ordered || checking()) return;
    this.ordered = key;
    setAgentOrder(addresses);
  }

  list(t, keyboard = true) {
    const { data, colors, where } = this.data();
    if (keyboard) this.order(data, foldedSections());
    const head = this.filters(t, data, colors, where), entries = this.entries(t, data, colors);
    const lead = entries[0]?.heading ? entries[0] : null, rows = lead ? entries.slice(1) : entries;
    const rings = usageRings(), usage = rings.length ? [{ id: "glass-sidebar-usage", act: openUsage, child: null }] : [];
    if (keyboard) this.settle([...head.stops.map(stop => ({ ...stop, child: null })), ...(lead ? lead.stops.map(stop => ({ ...stop, child: "lead" })) : []), ...rows.flatMap((e, child) => e.stops.map(stop => ({ ...stop, child }))), ...usage]);
    const held = keyboard && this.holder() !== null && rows[this.stops[this.at].child];
    if (held) held.keep = true;
    if (this.after !== null) {
      const { key, folded } = this.after;
      this.reveal = { fold: rows.findIndex(e => e.key === key), key, folded };
      this.after = null;
    }
    const { top, bottom, draw } = this.lazy("glass-sidebar-rows", rows, GAP, [HALO, ROWS_FOOT], lead, true);
    const filterRow = head.draw().pt(sheetInset(layout())).when(!lead, el => el.pb(FOLD));
    const body = v_flex().id("glass-sidebar-list").relative().size_full().min_h(0);
    return (keyboard ? this.keyed(body) : body)
      .child(filterRow)
      .when(Boolean(lead), el => el.child(v_flex().id("glass-sidebar-sticky").flex_none().px(LIST_PAD).pb(FOLD).child(lead.draw())))
      .child(v_flex().id("glass-sidebar-area").flex_1().min_h(0).on_size_change(this.spaced)
        .when(top.length > 0, el => el.child(v_flex().id("glass-sidebar-stack").flex_none().px(LIST_PAD).pb(GAP).gap(GAP).children(top)))
        .child(this.scrolled(v_flex().id("glass-sidebar-rows").flex_1().min_h(0).px(LIST_PAD).pt(HALO).pb(ROWS_FOOT).gap(GAP).overflow_y_scrollbar(), false)
          .children(draw()))
        .when(bottom.length > 0, el => el.child(v_flex().id("glass-sidebar-below").flex_none().px(LIST_PAD).pt(GAP).gap(GAP).children(bottom))))
      .when(rings.length > 0, el => el.child(this.usage(t, rings, "glass-sidebar-usage", h_flex().flex_wrap().px(14).pt(8).pb(12).gap(10), "usage-")));
  }

  scrolled(el, sized = true) {
    return el.track_scroll(this.scroll).when(sized, e => e.on_size_change(this.resized)).on_mouse_move(this.moved).on_scroll_wheel(this.wheel);
  }

  viewHeight() {
    return this.scroll.viewport_size().height || this.tall || VIEW;
  }

  strays(d = 0) {
    if (!this.band) return false;
    const at = this.scroll.offset().y;
    const turned = y => this.signAt(Math.min(Math.max(y, 0), this.limit)) !== this.sig;
    return at - d < this.band.from || at + this.viewHeight() + d > this.band.to || turned(at) || turned(at - d) || turned(at + d);
  }

  follow(id, items, at, height, topOf, span, up = 0, down = 0) {
    if (this.holder() !== null) return null;
    const first = items.findIndex(it => it.held), was = this.placed;
    if (first < 0) {
      this.placed = { id, card: null };
      return null;
    }
    let last = first;
    while (items[last + 1]?.held === items[first].held) last++;
    const { held: card, section } = items[first], top = topOf(first), bottom = top + span(first, last);
    const found = items.slice(0, first).reduce((sum, it) => sum + (this.sizes.get(it.key)?.found ?? 0), 0);
    for (const it of items) if (this.sizes.get(it.key)?.found) this.sizes.get(it.key).found = 0;
    this.placed = { id, card, section, top, bottom, height, up, down };
    if (was?.id !== id || was.card !== card || was.section !== section) return { first, last };
    const seen = (a, b, h = height, u = up, d = down) => a >= at + u && b <= at + h - d;
    return (was.top + found !== top || was.height !== height) && seen(was.top + found, was.bottom + found, was.height, was.up, was.down) && !seen(top, bottom) ? { first, last } : null;
  }

  lazy(id, items, gap, [pad, foot], lead = null, stick = false) {
    const zoom = zoomOf(), want = this.reveal, folding = want?.fold !== undefined, raw = this.scroll.offset().y, area = stick && this.space !== null ? this.space : this.viewHeight() + this.room;
    this.reveal = undefined;
    const used = items.map(it => this.given(it));
    const sizes = items.map((it, i) => used[i] + (it.top ?? 0)), keep = new Set(items.flatMap((it, i) => it.keep ? [i] : []));
    if (this.pin && !folding && (want !== undefined || Math.abs(raw - this.pin.at) > 1)) this.pin = null;
    const shut = new Set([lead, ...items].filter(it => it?.heading && it.shut).map(it => it.key)), held = new Map([...this.pin?.rooms ?? []].filter(([key]) => shut.has(key)));
    const starts = [];
    const lay = () => sizes.forEach((h, i) => { starts[i] = i ? starts[i - 1] + sizes[i - 1] + gap + (held.get(items[i - 1].key) ?? 0) : pad; });
    lay();
    const span = (a, b) => b < a ? -gap : starts[b] + sizes[b] - starts[a];
    let reveal = null;
    if (folding) {
      const next = items.findIndex((it, i) => i > want.fold && it.heading), place = want.fold < 0 ? "top" : this.fixed.get(want.key);
      const room = place === "bottom" && next >= 0 && this.tops.has(items[next].key) ? Math.max(0, this.tops.get(items[next].key) - starts[next]) : 0;
      if (want.folded) held.set(want.key, room);
      else held.delete(want.key);
      if (room) lay();
      if (place === "top" && items[want.fold + 1] && (want.folded || !items[want.fold + 1].heading)) reveal = want.fold + 1;
    }
    this.pin = held.size ? { at: this.pin?.at ?? raw, rooms: held } : null;
    const total = span(0, items.length - 1), base = pad + total + gap;
    const reach = fill => Math.max(0, base - gap + foot + (fill > 0 ? gap + fill : 0) - area);
    let fill = stick ? Math.max(0, this.pin ? raw + area - base : Math.min(this.fill, raw + area - base)) : 0;
    const now = Math.min(raw, reach(fill));
    const runs = new Map();
    for (let i = 0, j = 0; i < items.length; i = ++j) {
      while (items[i].card !== undefined && items[j + 1]?.card === items[i].card) j++;
      if (!items[i].heading) (runs.get(items[i].section) ?? runs.set(items[i].section, []).get(items[i].section)).push(span(i, j));
    }
    if (stick) this.tallest = new Map([lead, ...items].filter(it => it?.heading).map(it => [it.section, it.shut ? this.tallest.get(it.section) ?? [] : runs.get(it.section) ?? []]));
    const tallest = [runs.get(undefined) ?? [], ...(stick ? this.tallest.values() : runs.values())].flat().reduce((most, h) => h + 2 * pad <= area + EPS ? Math.max(most, h) : most, 0);
    const config = stacking(stick ? items.flatMap((it, i) => it.heading ? [i] : []) : [], starts, sizes, gap, area, tallest + 2 * pad);
    const fixedIn = (c, i) => c.top.includes(i) || c.bottom.includes(i), here = config(now);
    const key = folding ? reveal : items[want] && !fixedIn(here, want) ? want : null;
    const followed = this.follow(id, items, now, area, i => starts[i], span, here.up, here.down), show = key === null ? followed : { first: key, last: key };
    let at = now, aim = key;
    if (show) {
      const { first, last } = show, top = starts[first], bottom = top + span(first, last);
      let end = last;
      for (let i = first; i <= last; i++) keep.add(i);
      if (top < now + here.up - EPS) at = config.upTo(top);
      else if (bottom > now + area - here.down + EPS) {
        const whole = config.downTo(bottom), there = config(whole);
        [at, end] = bottom - top <= area - there.up - there.down + EPS ? [whole, last] : [config.downTo(top + span(first, first)), first];
      }
      if (key === null) aim = top < now + here.up ? first : end;
    }
    if (aim !== null && fixedIn(config(at), aim)) {
      const near = at < now ? aim + 1 : aim - 1;
      if (items[near] && !items[near].heading) [at, aim] = [at < now ? config.upTo(starts[near]) : config.downTo(starts[near] + sizes[near]), near];
      if (fixedIn(config(at), aim)) [at, aim] = [now, null];
      else keep.add(aim);
    }
    if (this.pin) {
      fill = Math.max(0, at + area - base);
      if (folding) this.pin = { ...this.pin, at };
    }
    const limit = reach(fill), shown = config(at), flow = items.flatMap((_, i) => fixedIn(shown, i) ? [] : [i]), view = area - shown.up - shown.down;
    const from = at - pad - OVER, to = at - pad + view + OVER, end = flow.reduce((sum, i) => sum + sizes[i] + gap, -gap) + (fill > 0 ? gap + fill : 0);
    const plan = spans(flow.map(i => sizes[i]), gap, from, to, new Set(flow.flatMap((i, p) => keep.has(i) ? [p] : []))).map(p => typeof p === "number" ? flow[p] : { at: flow[p.at], h: p.h });
    this.band = { from: from <= 0 ? -Infinity : from + pad, to: to >= end ? Infinity : to + pad };
    this.drawnFor = area;
    this.fill = fill;
    this.room = shown.up + shown.down;
    this.limit = limit;
    this.sig = shown.sig;
    this.signAt = y => config(y).sig;
    this.fixed = new Map([...shown.top.map(i => [items[i].key, "top"]), ...shown.bottom.map(i => [items[i].key, "bottom"])]);
    this.tops = new Map(items.flatMap((it, i) => it.heading ? [[it.key, starts[i]]] : []));
    if (aim !== null) this.scroll.scroll_to_item(plan.indexOf(aim));
    const drawn = i => {
      const it = items[i], grown = it.halo && this.holder() === it.halo ? 2 * HALO : 0;
      return it.draw().on_size_change((size, cx) => this.measure(it, size.height / zoom - grown, used[i], cx)).on_scroll_wheel(this.wheel);
    };
    return { top: shown.top.map(drawn), bottom: shown.bottom.map(drawn), draw: () => [...plan.map(p => typeof p === "number" ? drawn(p)
      : div().id(`${id}-skip-${p.at}`).flex_none().h(p.h).on_scroll_wheel(this.wheel)), ...(fill > 0 ? [div().id(`${id}-fill`).flex_none().h(fill).on_scroll_wheel(this.wheel)] : [])] };
  }

  given(item) {
    const had = this.sizes.get(item.key);
    if (had?.shape === item.shape) return had.h;
    const h = this.shapes.get(item.shape) ?? guess(item.shape);
    this.sizes.set(item.key, { shape: item.shape, h });
    return h;
  }

  measure(item, h, used, cx) {
    if (!(h >= 0)) return;
    const had = this.sizes.get(item.key), found = had?.measured ? had.found : h - (had?.h ?? h);
    this.sizes.set(item.key, { shape: item.shape, h, measured: true, found });
    this.shapes.set(item.shape, h);
    if (Math.abs(h - used) > 0.5) cx.notify();
  }

  railCard(t, card, color) {
    return v_flex().relative().w(38).flex_none().items_center().gap(4).px(5).py(6).rounded(12).bg(cardGround(t, card)).border_1().border_color(t.border)
      .child(projectMark(t, card, color, 28))
      .children(card.lines.map(l => div().id(`rail-bar-${l.id}`).w(22).h(5).flex_none().rounded(3).bg(markFill(t, color)).opacity(0.4)));
  }

  railPane(t, r) {
    return div().size(28).flex().items_center().justify_center().rounded(8)
      .when(r.selected, el => el.bg(t.selected)).child(programIcon(t, r, 14));
  }

  agentTile(t, card, colors) {
    const r = card.lead, mark = statusMark(t, card.status);
    return v_flex().relative().w(36).flex_none().p(2).rounded(10).bg(cardGround(t, card)).border_1().border_color(t.border)
      .child(v_flex().items_center().gap(3).py(3).rounded(7).when(card.active, el => el.bg(t.selected))
        .child(projectMark(t, card.mark, colors[card.mark.space], 14))
        .child(programIcon(t, r, 14)))
      .when(Boolean(mark), el => el.child(div().id(`rail-agent-mark-${card.key}`).absolute().top(-3).right(-3).child(mark)));
  }

  prTile(t, card, colors) {
    const mark = card.url || card.opening ? this.leaveMark(t, card, kind => `rail-pr-${kind}-${card.key}`, 10) : statusMark(t, card.status);
    return v_flex().relative().w(36).flex_none().p(2).rounded(10).bg(cardGround(t, card)).border_1().border_color(t.border)
      .child(v_flex().items_center().gap(2).py(2).rounded(7).when(card.rows.some(r => r.selected), el => el.bg(t.selected))
        .child(projectMark(t, card.mark, colors[card.mark.space], 14))
        .child(prPill(t, card.pr, `rail-pr-${card.key}-pr`, card.extra.length, true)))
      .when(Boolean(mark), el => el.child(div().id(`rail-pr-mark-${card.key}`).absolute().top(-3).right(-3).child(mark)));
  }

  fit(root) {
    const node = findNode(root, SIDEBAR);
    const seen = JSON.stringify([node?.size ?? null, Boolean(node?.hidden), findNode(root, TOP_BLOCK)?.size ?? null]);
    if (seen !== this.seen) {
      if (seen !== this.sent) this.sent = null;
      this.seen = seen;
      this.fitted = false;
      return;
    }
    if (this.fitted) return;
    this.fitted = true;
    const want = fitting(root);
    if (!want || (this.sent === seen && this.tries >= TRIES)) return;
    this.tries = this.sent === seen ? this.tries + 1 : 1;
    this.sent = seen;
    this.seen = null;
    run("layout.resize", want);
  }

  peek() {
    if (this.peeked) closeOverlay(this.peeked);
    this.peeked = openOverlay({ mod: "glass-sidebar", kind: "window", frame: "none", props: { part: "peek" }, at: { x: 0, y: 0 }, width: openWidth(layout()), height: 1 });
  }

  railView(t) {
    const { data, colors } = this.data();
    this.order(data);
    const open = openProjects(), rows = [];
    const add = (id, shape, face, label, act, fold, card = null, section = null) => rows.push({ key: id, shape, halo: id, held: card && heldOf(card), section, draw: () => this.pressable(t, id, face(), 10, label(), act), stop: { id, act, fold } });
    const project = projectOf(), { sections, away } = this.arranged(data, filterOf(), project), others = this.others(data, project);
    const gap = id => { if (rows.length) rows.push({ key: id, shape: "rail-gap", draw: () => div().id(id).flex_none().h(RAIL_GAP) }); };
    const tile = section => card => card.pr ? add(`rail-pr-${card.key}`, "rail-pr", () => this.prTile(t, card, colors), () => cardLabel(card, this.machineOf(card)), this.act(card), null, card, section)
      : add(`rail-agent-${card.key}`, "rail-agent", () => this.agentTile(t, card, colors), () => cardLabel(card, this.machineOf(card)), this.act(card), null, card, section);
    sections.forEach(s => s.cards.forEach(tile(s.status)));
    if (away.length) gap("rail-away-gap");
    away.forEach(tile("away"));
    if (others.length) gap("rail-gap");
    for (const card of others) {
      const own = this.cardStop(card, open);
      add(`rail-card-${card.key}`, `rail-card:${card.lines.length}`, () => this.railCard(t, card, colors[card.space]), () => repoLabel(card, own.unfolded, this.machineOf(card)), own.act, own.fold, card, "others");
      for (const line of card.lines) if (isOpen(line, open)) for (const r of line.rows) add(`rail-row-${r.pane}`, "rail-row", () => this.railPane(t, r), () => rowLabel(r), () => showPane(r), null, card, "others");
    }
    const rings = usageRings();
    this.settle([...rows.flatMap((e, child) => e.stop ? [{ ...e.stop, child }] : []), ...(rings.length ? [{ id: "rail-usage", act: openUsage, child: null }] : [])]);
    if (this.holder() !== null && rows[this.stops[this.at].child]) rows[this.stops[this.at].child].keep = true;
    return this.keyed(v_flex().id("glass-sidebar-rail").relative().size_full().min_h(0).items_center()
      .on_hover(hovered => { if (hovered) this.peek(); }))
      .child(this.scrolled(v_flex().id("rail-rows").flex_1().min_h(0).w_full().items_center().py(RAIL_PAD).gap(RAIL_GAP).overflow_y_scrollbar())
        .children(this.lazy("rail-rows", rows, RAIL_GAP, [RAIL_PAD, RAIL_PAD]).draw()))
      .when(rings.length > 0, el => el.child(this.usage(t, rings, "rail-usage", v_flex().items_center().pb(12).gap(8), "rail-ring-", INNER)));
  }

  peekView(t) {
    const shut = () => {
      if (this.shut) return;
      this.shut = true;
      closeOverlay(props()?.overlay);
    };
    const root = layout();
    if (!collapsed(root)) {
      shut();
      return div();
    }
    const width = openWidth(root);
    return BUTTONS.reduce((el, button) => el.on_mouse_down(button, stop), v_flex().id("glass-sidebar-peek").size_full().bg(veil(t))
      .on_hover(hovered => { if (!hovered) shut(); })
      .on_window_mouse_move(e => { if (e.position.x / (Number(settings()?.zoom) || 1) >= width) shut(); })
      .on_mouse_down_out(shut))
      .child(div().id("glass-sidebar-peek-top").flex_none().h(TOP).child(this.top(t, false)))
      .child(div().id("glass-sidebar-peek-list").flex_1().min_h(0).child(this.list(t, false)));
  }

  render() {
    const t = grounded(theme());
    if (this.part === "top") return this.top(t);
    if (this.part === "list" || this.part === "peek") {
      const now = Date.now();
      this.triedAt = now;
      const drawn = this.part === "peek" ? this.peekView(t) : collapsed(layout()) ? this.railView(t) : this.list(t);
      this.drewAt = now;
      this.heldFor = this.heldNow;
      return drawn;
    }
    if (this.part === "ask") return this.askView(t);
    if (this.part === "clones") return this.pickerView(t);
    return div();
  }
}
