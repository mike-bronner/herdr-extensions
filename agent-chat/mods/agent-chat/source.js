import { complete, utf8Length } from "./panel.js";
import { createStream } from "./stream.js";
import { quiet } from "./trace.js";

export const HOST_PROTOCOL = 1;
export const BEAT_MS = 2000;
export const STALE_MS = 15000;
export const RECHECK_MS = 5000;
export const SEGMENT_BYTES = 262144;
export const STATE_BYTES = 524288;
export const INIT_BYTES = 524288;
export const LIVE_BYTES = 262144;
export const ATTACH_BYTES = 1048576;
export const TAIL_WAIT_MS = 20000;
export const TAIL_TIMEOUT_MS = 30000;
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];
export const READ_LIMIT_MS = 10000;
export const WATCH_MS = 2500;
export const PASS_LIMIT_MS = 20000;
export const IDLE_MS = 10000;
export const WATCH_PASSES = 2;
export const LOST_MS = 30000;
export const PULSE_GAP_MS = 5000;
export const SKIP_AFTER = 2;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const asList = (value) => (Array.isArray(value) ? value : []);
const SEGMENT = /\/log\/(\d{12})\.jsonl$/;
const SESSION_LABEL = "agent-chat.session";
const DROPPED = new Error("pass dropped");
const machineOf = (address) => (address.includes("/") ? address.slice(0, address.indexOf("/")) : null);
const BUILDS = Symbol.for("agent-chat.builds");
const BUILD = (globalThis[BUILDS] = (globalThis[BUILDS] ?? 0) + 1);
const NEWEST = Symbol.for("agent-chat.newest-build");
const LINKS = (globalThis[Symbol.for("agent-chat.links")] ??= new Set());

export const hostRunning = (terminals, id, machine = null) => asList(terminals).some((entry) => isObject(entry) && entry.state === "live" && typeof entry.address === "string" && entry.address !== "" && entry.labels?.[SESSION_LABEL] === id && machineOf(entry.address) === (machine || null));

export const segmentName = (first) => `${String(first).padStart(12, "0")}.jsonl`;

export function startOf(segments, budget = ATTACH_BYTES) {
  const list = asList(segments).filter((segment) => isObject(segment) && Number.isInteger(segment.first) && segment.first > 0 && Number.isFinite(segment.bytes)).sort((a, b) => a.first - b.first);
  let total = 0;
  let first = null;
  for (let at = list.length - 1; at >= 0; at -= 1) {
    total += list[at].bytes;
    if (total > budget && first !== null) break;
    first = list[at].first;
  }
  return first;
}

const stubSeqs = (state, first) => [...new Set(asList(state?.requests).filter((entry) => isObject(entry) && entry.stub === true && Number.isInteger(entry.seq) && entry.seq > 0 && entry.seq < first).map((entry) => entry.seq))];

function segmentOf(segments, seq) {
  const firsts = asList(segments).map((segment) => segment?.first).filter((first) => Number.isInteger(first) && first > 0 && first <= seq);
  return firsts.length ? Math.max(...firsts) : null;
}

const requestAt = (line, seqs) => isObject(line) && line.kind === "request" && seqs.includes(line.seq);

function logEnd(state) {
  const valid = asList(state?.segments).filter((segment) => isObject(segment) && Number.isInteger(segment.first) && Number.isFinite(segment.bytes));
  return valid.reduce((end, segment) => (segment.first > end.first ? segment : end), { first: 0, bytes: 0 });
}

function olderState(next, than) {
  if (!isObject(than) || next.run !== than.run) return false;
  const [a, b] = [logEnd(next), logEnd(than)];
  return a.first < b.first || (a.first === b.first && a.bytes < b.bytes);
}

export function streamSink(make = createStream, rest = {}) {
  let stream = make();
  return {
    ...rest,
    stream: () => stream,
    state: (state) => {
      for (const running of asList(state?.bangs)) if (isObject(running)) stream.bang({ kind: "bang", qid: running.qid, command: running.command });
      rest.state?.(state);
    },
    line: (line) => {
      if (line.kind === "sdk" || line.kind === "history") stream.take(line.msg);
      else if (line.kind === "bang" || line.kind === "bang_result") stream.bang(line);
    },
    live: (file, read) => stream.live(file, read),
    reset: () => {
      stream = make();
      rest.reset?.();
    },
  };
}

export function createSource({ id, machine = null, root, host, sink = {}, io, trace = quiet, resume = null, revived = false }) {
  const dir = `${root}/hosts/${id}`;
  const remote = typeof machine === "string" && machine !== "";
  let pos = isObject(resume?.pos) ? { ...resume.pos } : null;
  let done = pos && { ...pos };
  let attaching = false;
  let initPending = false;
  let moves = 0;
  let calling = null;
  let state = null;
  let live = null;
  let staleAt = null;
  let heard = new Set();
  let wantInit = resume?.init === true;
  let exited = null;
  let dying = false;
  let over = false;
  let watch = null;
  let missed = new Set();
  let chain = Promise.resolve();
  let failed = false;
  let failing = false;
  let dropped = false;
  let waiting = false;
  let linked = revived ? null : true;
  let stuck = false;
  let from = null;
  let inside = null;
  let beatAt = io.now();
  let idle = false;
  let unbeaten = 0;
  let wire = null;
  let wireAt = 0;
  let wireFails = 0;
  let pushedInit = false;
  const reading = new Set();

  function report(name, ...args) {
    if (typeof sink[name] !== "function") return undefined;
    const was = calling;
    calling = name === "line" ? `line:${args[0]?.kind}` : name;
    try {
      return sink[name](...args);
    } finally {
      calling = was;
    }
  }

  const fresh = (run, first) => ({ run, first, offset: 0, bytes: 0, seq: first - 1 });
  const mark = () => (pos ? `${pos.run}:${pos.first}:${pos.bytes}:${pos.seq}` : null);

  function serial(call) {
    const next = chain.then(() => (over ? undefined : call()));
    chain = next.catch(() => {});
    return next;
  }

  const guarded = (pass, call, clears, detail = {}) => serial(async () => {
    const run = { pass, at: io.now(), touched: io.now(), checks: 0, dropped: false, drop: null };
    const dropped = new Promise((resolve) => {
      run.drop = resolve;
    });
    failed = false;
    from = mark();
    inside = run;
    moves += 1;
    trace.note("enter", { pass, ...detail });
    try {
      await Promise.race([call(), dropped]);
      failed ||= run.dropped;
    } catch (error) {
      failed = true;
      trace.anomaly("threw", { pass, error: String(error?.message ?? error), stack: String(error?.stack ?? "") });
      report("error", { path: dir, reason: "threw", error });
      ends();
    }
    trace.note("exit", { pass, failed, ms: io.now() - run.at });
    inside = null;
    moves += 1;
    stuck = failed && mark() === from;
    if (!over && failed !== failing && (failed || clears)) failing = failed;
    link();
    return !failed;
  });

  function link() {
    const up = !failing && !dropped && !waiting;
    if (over || up === linked) return;
    linked = up;
    report("link", up);
  }

  const touch = (run) => {
    if (!run) return;
    moves += 1;
    run.touched = io.now();
    run.checks = 0;
  };

  function still(run) {
    if (run?.dropped) throw DROPPED;
    touch(run);
  }

  async function hosting(run = inside) {
    let up;
    try {
      up = (await io.hosting?.()) === true;
    } catch {
      up = false;
    }
    still(run);
    return up;
  }

  function finish(name, value) {
    if (over) return;
    over = true;
    watch?.cancel();
    report(name, value);
  }

  function read(path) {
    const run = inside;
    touch(run);
    const entry = { path, run, at: io.now(), late: false, passes: 0 };
    trace.note("read", { path });
    const given = new Promise((_, reject) => {
      entry.give = () => reject(new Error(`read of ${path} gave no answer in ${READ_LIMIT_MS} ms`));
    });
    reading.add(entry);
    const answer = new Promise((resolve) => resolve(io.read(path)));
    const settled = (outcome) => {
      const fields = { path, outcome, ms: io.now() - entry.at };
      if (entry.late) trace.anomaly("late", fields);
      else trace.note("read-end", fields);
    };
    answer.then((text) => settled(typeof text === "string" ? "text" : "absent"), () => settled("error"));
    return Promise.race([answer, given]).finally(() => reading.delete(entry)).then((text) => {
      still(run);
      return text;
    }, (error) => {
      still(run);
      throw error;
    });
  }

  function dropStuck(now) {
    const run = inside;
    if (!run || run.dropped || [...reading].some((entry) => entry.run === run && !entry.late)) return;
    run.checks += 1;
    if (run.checks < WATCH_PASSES || now - run.touched < PASS_LIMIT_MS) return;
    run.dropped = true;
    trace.anomaly("stuck", { pass: run.pass, ms: now - run.at, quiet_ms: now - run.touched, sink: calling });
    run.drop();
  }

  function giveUp(now) {
    for (const entry of reading) {
      entry.passes += 1;
      if (entry.late || entry.passes < WATCH_PASSES || now - entry.at < READ_LIMIT_MS) continue;
      entry.late = true;
      trace.anomaly("read-timeout", { path: entry.path, ms: now - entry.at, pass: inside?.pass ?? null });
      entry.give();
    }
  }

  async function whole(path, limit) {
    let text;
    try {
      text = await read(path);
    } catch (error) {
      if (error === DROPPED) throw error;
      failed = true;
      report("error", { path, reason: "unreadable", error });
      return undefined;
    }
    if (typeof text !== "string") return null;
    if (utf8Length(text) > limit) {
      report("error", { path, reason: "too-large" });
      return false;
    }
    return text;
  }

  async function object(name, limit) {
    const text = await whole(`${dir}/${name}`, limit);
    if (typeof text !== "string") return text;
    try {
      const value = JSON.parse(text);
      return isObject(value) ? value : false;
    } catch {
      return false;
    }
  }

  function hand(line) {
    if (!isObject(line) || !Number.isInteger(line.seq) || line.seq <= pos.seq) return false;
    pos.seq = line.seq;
    if (line.kind === "initialize") wantInit = true;
    if (line.kind === "exit") exited = { reason: line.reason ?? null, code: line.code ?? null, unsent: asList(line.unsent), error: typeof line.error === "string" ? line.error : null, signal: typeof line.signal === "string" ? line.signal : null };
    report("line", line);
    if (!attaching) done = { ...pos };
    return true;
  }

  function showLive() {
    if (live) report("live", live, pos.seq);
  }

  function takeLive(file) {
    if (!isObject(file) || file.run !== pos.run || file.rev === live?.rev) return;
    live = file;
    showLive();
  }

  function takeState(next) {
    if (next.protocol !== HOST_PROTOCOL) {
      finish("mismatch", next.protocol ?? null);
      return false;
    }
    if (pos && next.run !== pos.run) return null;
    if (olderState(next, state)) return true;
    state = next;
    report("state", next);
    dial();
    return true;
  }

  function reset() {
    report("reset");
    pos = null;
    done = null;
    state = null;
    live = null;
    staleAt = null;
    heard = new Set();
    wantInit = false;
    exited = null;
    dying = false;
    missed = new Set();
    pushedInit = false;
  }

  function ends(gone = false, unread = failed && (!pos || behind())) {
    if (exited) finish("ended", exited);
    else if (unread && !(stuck && mark() === from)) return;
    else if (isObject(state?.ended)) finish("ended", { reason: state.ended.reason ?? null, code: state.ended.code ?? null, unsent: asList(state.ended.unsent), error: null, signal: null });
    else if (gone) lost();
  }

  function settle(gone = false) {
    ends(gone);
    if (!over && state) report("synced", state);
  }

  const lost = () => finish("ended", { reason: "lost", code: null, unsent: asList(state?.queue?.items), error: null, signal: null });

  function newer() {
    const firsts = [...heard, ...asList(state?.segments).map((segment) => segment?.first)].filter((first) => Number.isInteger(first) && first > pos.first);
    return firsts.length ? Math.min(...firsts) : null;
  }

  function behind() {
    if (newer() !== null) return true;
    const segment = asList(state?.segments).find((item) => item?.first === pos.first);
    return Number.isFinite(segment?.bytes) && segment.bytes > pos.bytes;
  }

  async function readSegment() {
    const text = await whole(`${dir}/log/${segmentName(pos.first)}`, SEGMENT_BYTES);
    if (typeof text !== "string") return false;
    let moved = false;
    for (const raw of complete(text.slice(pos.offset)).split("\n").slice(0, -1)) {
      pos.offset += raw.length + 1;
      pos.bytes += utf8Length(raw) + 1;
      if (!raw) continue;
      let line;
      try {
        line = JSON.parse(raw);
      } catch {
        report("error", { path: `${dir}/log/${segmentName(pos.first)}`, reason: "bad-line" });
        continue;
      }
      moved = hand(line) || moved;
    }
    if (moved) showLive();
    return true;
  }

  async function readLog() {
    for (;;) {
      if (!(await readSegment())) return;
      const next = newer();
      if (next === null || exited) return;
      heard.delete(next);
      Object.assign(pos, { first: next, offset: 0, bytes: 0 });
    }
  }

  function due() {
    missed = new Set(stubSeqs(state, Infinity).filter((seq) => missed.has(seq)));
    return [...missed];
  }

  async function readStubs(seqs, segments) {
    for (const segment of new Set(seqs.map((seq) => segmentOf(segments, seq)))) {
      const text = segment === null ? null : await whole(`${dir}/log/${segmentName(segment)}`, SEGMENT_BYTES);
      for (const seq of seqs.filter((item) => segmentOf(segments, item) === segment)) {
        if (text === undefined) missed.add(seq);
        else missed.delete(seq);
      }
      if (typeof text !== "string") continue;
      for (const raw of complete(text).split("\n")) {
        let line;
        try {
          line = JSON.parse(raw);
        } catch {
          continue;
        }
        if (requestAt(line, seqs)) report("request", line);
      }
    }
  }

  async function tailStubs(seqs) {
    for (const seq of seqs) {
      const reply = await tail([host, "tail", "--id", id, "--from", String(seq), "--max-bytes", "1"]).catch(() => undefined);
      if (over) return;
      if (reply === undefined) missed.add(seq);
      else missed.delete(seq);
      if (reply?.run !== pos.run) continue;
      const line = asList(reply.lines).find((item) => requestAt(item, [seq]));
      if (line) report("request", line);
    }
  }

  async function readInit() {
    if (!wantInit) return;
    wantInit = false;
    initPending = true;
    try {
      const init = await object("init.json", INIT_BYTES);
      if (init) report("init", init);
    } finally {
      initPending = false;
    }
  }

  async function readLive() {
    takeLive(await object("live.json", LIVE_BYTES));
  }

  async function useState(given) {
    const next = given === undefined ? await object("state.json", STATE_BYTES) : isObject(given) && given;
    if (!next) return false;
    const taken = takeState(next);
    if (taken === null) {
      reset();
      await attach();
      return false;
    }
    if (taken && Number.isInteger(next.first_seq) && next.first_seq > pos.seq + 1) {
      reset();
      await attach();
      return false;
    }
    return taken;
  }

  async function attach() {
    const next = await object("state.json", STATE_BYTES);
    if (next === null) return finish("missing", { id, machine });
    if (!next) return;
    if (!takeState(next)) return;
    const first = startOf(next.segments) ?? (Number.isInteger(next.first_seq) ? next.first_seq : 1);
    pos = fresh(next.run, first);
    wantInit = true;
    attaching = true;
    try {
      await readStubs(stubSeqs(next, first), next.segments);
      await readLog();
      await readLive();
      await readInit();
    } finally {
      attaching = false;
    }
    done = { ...pos };
    settle();
  }

  const reload = () => (pos ? full() : attach());

  async function full() {
    if (!(await useState())) return;
    await readLog();
    await readLive();
    await readInit();
    settle();
  }

  async function batch(paths) {
    if (!pos) return attach();
    if (paths.some((path) => path === dir || !path.startsWith(`${dir}/`))) return full();
    for (const path of paths) {
      const found = SEGMENT.exec(path);
      if (found && path.startsWith(`${dir}/log/`) && Number(found[1]) > pos.first) heard.add(Number(found[1]));
    }
    const has = (name) => paths.includes(`${dir}/${name}`);
    if (has("state.json") && !(await useState())) return;
    if (has("log") || isObject(state?.ended) || paths.some((path) => path.startsWith(`${dir}/log/`))) await readLog();
    if (has("live.json")) await readLive();
    await readInit();
    settle();
  }

  async function check(now, run) {
    if (over || !Number.isFinite(state?.beat_at) || now - state.beat_at <= STALE_MS) {
      staleAt = null;
      waiting = false;
      return;
    }
    if (staleAt === null) staleAt = now;
    else if (now - staleAt >= RECHECK_MS) {
      waiting = await hosting(run);
      if (!waiting) lost();
    }
  }

  function tick() {
    if (remote) return Promise.resolve();
    return guarded("tick", async () => {
      const run = inside;
      try {
        if (!pos) return await attach();
        if (await useState()) {
          await readStubs(due(), state.segments);
          if (behind() || isObject(state.ended)) await readLog();
          if (state.session_state === "running") await readLive();
          await readInit();
          settle();
        }
      } finally {
        if (!run.dropped) await check(io.now(), run);
      }
    }, true);
  }

  async function follow() {
    let restart = true;
    while (!over) {
      watch = io.watch(dir);
      trace.note("watch");
      if (restart) await guarded("reload", reload, true);
      let paths;
      try {
        paths = await watch;
      } catch {
        paths = null;
      }
      trace.note("watched", { paths: paths?.length ?? null });
      if (over) return;
      restart = !paths?.length;
      if (paths === null) await io.sleep(BEAT_MS);
      else if (paths.length) await guarded("batch", () => batch(paths), false);
    }
  }

  async function beat() {
    while (!over) {
      await io.sleep(BEAT_MS);
      await tick();
      beatAt = io.now();
      moves += 1;
      idle = false;
      unbeaten = 0;
      trace.note("beat");
    }
  }

  async function watchdog() {
    while (!over) {
      await io.sleep(WATCH_MS);
      if (over) return;
      const now = io.now();
      giveUp(now);
      dropStuck(now);
      unbeaten += 1;
      if (!idle && unbeaten >= WATCH_PASSES && now - beatAt >= IDLE_MS) {
        idle = true;
        trace.anomaly("idle", { loop: "beat", ms: now - beatAt, pass: inside?.pass ?? null, in_pass_ms: inside ? now - inside.at : null });
      }
      trace.flush();
    }
  }

  function pushLine(frame) {
    let line = null;
    try {
      line = typeof frame.text === "string" ? JSON.parse(frame.text) : null;
    } catch {}
    if (!isObject(line) || !Number.isInteger(line.seq) || !Number.isInteger(frame.first) || !Number.isInteger(frame.at)) return full();
    if (line.seq <= pos.seq) return;
    if (line.seq !== pos.seq + 1) return full();
    if (frame.first !== pos.first) {
      if (frame.first !== line.seq || frame.at !== 0) return full();
      heard.delete(frame.first);
      Object.assign(pos, { first: frame.first, offset: 0, bytes: 0 });
    } else if (frame.at !== pos.bytes) return full();
    pos.offset += frame.text.length + 1;
    pos.bytes += utf8Length(frame.text) + 1;
    hand(line);
    if (line.kind === "initialize" && pushedInit) wantInit = false;
    showLive();
    settle();
  }

  async function pushed(frame) {
    if (!pos) return attach();
    if (frame.run !== pos.run || frame.t === "resync") return full();
    if (frame.t === "line") return pushLine(frame);
    if (frame.t === "live") return takeLive(frame.live);
    if (frame.t === "init" && isObject(frame.init)) {
      wantInit = false;
      pushedInit = true;
      return report("init", frame.init);
    }
    if (frame.t !== "state" || !(await useState(frame.state))) return;
    if (isObject(state.ended)) await readLog();
    await readInit();
    settle();
  }

  function dial() {
    const target = state?.push;
    if (remote || over || wire || typeof io.connect !== "function" || isObject(state?.ended) || io.now() < wireAt) return;
    if (!isObject(target) || !Number.isInteger(target.port) || target.port <= 0 || target.port > 65535 || typeof target.token !== "string" || !target.token) return;
    if ((globalThis[NEWEST] ?? 0) > BUILD) return;
    globalThis[NEWEST] = BUILD;
    for (const other of LINKS) if (other.build < BUILD) other.close();
    const link = { socket: null, n: 0, build: BUILD, retired: false };
    link.close = () => {
      link.retired = true;
      LINKS.delete(link);
      Promise.resolve(link.socket?.close()).catch(() => {});
    };
    LINKS.add(link);
    wire = link;
    listen(link, target);
  }

  async function listen(link, target) {
    try {
      link.socket = await io.connect(`ws://127.0.0.1:${target.port}/`);
      if (over || link.retired) return;
      await link.socket.write(JSON.stringify({ t: "hello", token: target.token }));
      while (!over && !link.retired) {
        const frame = JSON.parse(await link.socket.read());
        if (over || link.retired) return;
        if (!isObject(frame) || !Number.isInteger(frame.n)) throw new Error("bad frame");
        if (link.n === 0) {
          if (frame.t !== "welcome" || frame.n !== 1 || frame.protocol !== HOST_PROTOCOL) throw new Error("no welcome");
          wireFails = 0;
          trace.note("push-welcome");
          await guarded("welcome", reload, true);
        } else {
          const gap = frame.n !== link.n + 1;
          if (gap) trace.anomaly("push-gap", { expected: link.n + 1, got: frame.n });
          await guarded("push", () => (gap ? full() : pushed(frame)), false, { t: typeof frame.t === "string" ? frame.t : null, n: frame.n });
        }
        link.n = frame.n;
        await link.socket.write(JSON.stringify({ t: "ack", n: frame.n }));
      }
    } catch (error) {
      if (!over) trace.note("push-closed", { error: String(error?.message ?? error) });
    } finally {
      if (wire === link) wire = null;
      LINKS.delete(link);
      Promise.resolve(link.socket?.close()).catch(() => {});
      if (!over && !link.retired) {
        wireAt = io.now() + BACKOFF_MS[Math.min(wireFails, BACKOFF_MS.length - 1)];
        wireFails += 1;
        if (link.n > 0) guarded("dropped", reload, true);
      }
    }
  }

  function local() {
    return Promise.all([follow(), beat(), watchdog()]).catch((error) => {
      trace.anomaly("start-failed", { error: String(error?.message ?? error), stack: String(error?.stack ?? "") });
      throw error;
    });
  }

  function tailArgs(from) {
    return [
      host, "tail", "--id", id, "--from", String(from),
      ...(from === "latest" || dying ? [] : ["--wait", String(TAIL_WAIT_MS)]),
      ...(from !== "latest" && live ? ["--live-rev", String(live.rev)] : []),
      ...(from === "latest" || wantInit ? ["--with-init"] : []),
    ];
  }

  const call = (from) => tail(tailArgs(from));

  async function tail(args) {
    const result = await io.exec("node", args, { on: machine, timeout: TAIL_TIMEOUT_MS });
    if (result?.code === 3) return { missing: true };
    if (result?.code === 2) return { refused: result.stderr || result.stdout || "" };
    if (result?.code !== 0) throw new Error(`tail exited with ${result?.code}`);
    const reply = JSON.parse(result.stdout);
    if (!isObject(reply) || (reply.mismatch === undefined && !Number.isInteger(reply.run))) throw new Error("tail printed no reply");
    return reply;
  }

  async function receive(reply) {
    waiting = reply.alive === false && (await hosting());
    const gone = reply.alive === false && !waiting;
    dying = gone || isObject(reply.state?.ended);
    if (!pos) {
      if (!isObject(reply.state) || !takeState(reply.state)) return;
      const first = startOf(reply.state.segments) ?? (Number.isInteger(reply.state.first_seq) ? reply.state.first_seq : 1);
      pos = fresh(reply.state.run, first);
      if (isObject(reply.init)) report("init", reply.init);
      await tailStubs(stubSeqs(reply.state, first));
      return;
    }
    if (reply.run !== pos.run || reply.gap === true) return reset();
    if (isObject(reply.init)) {
      wantInit = false;
      report("init", reply.init);
    }
    const lines = asList(reply.lines);
    let moved = false;
    for (const line of lines) moved = hand(line) || moved;
    if (isObject(reply.state)) {
      const taken = takeState(reply.state);
      if (taken === null) return reset();
      if (!taken) return;
    }
    if (isObject(reply.live)) takeLive(reply.live);
    else if (moved) showLive();
    if (!exited && lines.length) return;
    settle(gone);
  }

  async function poll() {
    let misses = 0;
    while (!over) {
      let reply;
      from = mark();
      try {
        reply = await call(pos ? pos.seq + 1 : "latest");
        if (over) return;
        if (reply.missing) return finish("missing", { id, machine });
        if (reply.refused !== undefined) return finish("error", { reason: "refused", message: reply.refused });
        if (reply.mismatch !== undefined) return finish("mismatch", reply.mismatch);
        const attached = pos !== null;
        await receive(reply);
        if (attached && !over && missed.size) await tailStubs(due());
      } catch (error) {
        if (over) return;
        if (reply !== undefined) {
          report("error", { path: dir, reason: "threw", error });
          const lines = asList(reply.lines);
          ends(reply.alive === false && !waiting && !lines.length, pos === null || lines.length > 0);
          if (over) return;
          stuck = mark() === from;
        }
        dropped = true;
        link();
        await io.sleep(BACKOFF_MS[Math.min(misses, BACKOFF_MS.length - 1)]);
        misses += 1;
        continue;
      }
      dropped = false;
      link();
      misses = 0;
      stuck = false;
    }
  }

  return {
    start: () => (remote ? poll() : local()),
    tick,
    close() {
      over = true;
      watch?.cancel();
      wire?.close();
    },
    position: () => (pos ? { ...pos } : null),
    resumeAt(past = false) {
      const at = past ? pos : done;
      return at ? { pos: { ...at }, init: wantInit || initPending || attaching } : null;
    },
    confirm: () => (remote ? Promise.resolve(true) : guarded("confirm", reload, true).then((ok) => ok !== false)),
    moves: () => moves,
    stalled: (now) => (remote || over ? null : { pass: inside?.pass ?? null, in_pass_ms: inside ? now - inside.at : null, dropped: inside?.dropped ?? false, sink: calling, beat_ms: now - beatAt, seq: done?.seq ?? null, at: pos?.seq ?? null }),
  };
}

export function keepReading(options, make = createSource) {
  const trace = options.trace ?? quiet;
  const asks = new Set();
  let current = null;
  let closed = false;
  let revives = 0;
  let lastPulse = null;
  let seen = null;
  let unmoved = 0;
  let place = null;
  let times = 0;

  function open(resume, revived) {
    const source = make({
      ...options,
      resume,
      revived,
      sink: new Proxy({}, {
        get: (_, name) => {
          const call = options.sink?.[name];
          return typeof call === "function" ? (...args) => (source === current ? call(...args) : undefined) : undefined;
        },
      }),
    });
    current = source;
    seen = null;
    unmoved = 0;
  }

  function ask(entry) {
    const source = current;
    source.confirm().then((ok) => {
      if (source !== current) return;
      asks.delete(entry);
      entry.resolve(ok);
    });
  }

  function resumeOf(old, stall) {
    const at = old.resumeAt();
    const past = old.resumeAt(true);
    const key = JSON.stringify(past?.pos ?? null);
    if (key !== place) {
      place = key;
      times = 0;
    }
    if (!past || !String(stall.sink ?? "").startsWith("line:")) return at;
    times += 1;
    if (times <= SKIP_AFTER) return at;
    place = null;
    times = 0;
    const from = at?.pos.seq ?? null;
    const to = past.pos.seq;
    trace.anomaly("skipped", { seq: from, to, pass: stall.pass, sink: stall.sink });
    options.sink?.skipped?.({ from, to });
    return past;
  }

  open(null, false);
  return {
    start: () => current.start(),
    tick: () => current.tick(),
    position: () => current.position(),
    confirm: () => new Promise((resolve) => {
      const entry = { resolve };
      asks.add(entry);
      ask(entry);
    }),
    pulse(now) {
      if (closed) return false;
      const step = lastPulse === null ? 0 : Math.min(Math.max(now - lastPulse, 0), PULSE_GAP_MS);
      lastPulse = now;
      const moves = current.moves();
      if (moves !== seen) {
        seen = moves;
        unmoved = 0;
        return false;
      }
      unmoved += step;
      const stall = unmoved >= LOST_MS ? current.stalled(now) : null;
      if (!stall) return false;
      revives += 1;
      trace.anomaly("revive", { ...stall, quiet_ms: unmoved, revives });
      const old = current;
      try {
        old.close();
      } catch (error) {
        trace.anomaly("threw", { pass: "close", error: String(error?.message ?? error) });
      }
      open(resumeOf(old, stall), true);
      Promise.resolve(current.start()).catch(() => {});
      for (const entry of asks) ask(entry);
      return true;
    },
    close() {
      closed = true;
      current.close();
    },
  };
}
