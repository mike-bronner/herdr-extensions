import fcntl
import hashlib
import json
import math
import os
import re
import shutil
import signal
import socket
import sqlite3
import stat
import sys
import threading
import time
from datetime import date, datetime, timedelta

VERSION = 4
STATE = 6
KEPT = 5
GROWN = (("msgs", (("home", "TEXT"), ("seq", "INTEGER"))), ("spans", (("home", "TEXT"), ("seq", "INTEGER"))), ("files", (("seq", "INTEGER"),)))
CLAUDE_SUBS = ("projects",)
CODEX_SUBS = ("sessions", "archived_sessions")
IDLE_S = 300
COMMIT_S = 2.0
OUTPUT = threading.Lock()
NAMED_PATHS = 50
UNKNOWN_MODEL = "(unknown)"
TEMP_ROOTS = ("/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/")
TS_KEY = b'","timestamp":"'
CWD_KEY = b'"cwd":"'
STRING = re.compile(rb'((?:[^"\\]|\\.)*)"')
SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, agent TEXT, size INTEGER, mtime REAL, ino INTEGER, offset INTEGER, state TEXT, root TEXT, seq INTEGER);
CREATE TABLE IF NOT EXISTS msgs (key TEXT PRIMARY KEY, fid TEXT, agent TEXT, ts REAL, cwd TEXT, model TEXT, input INTEGER, output INTEGER,
  cache_read INTEGER, cache_write INTEGER, cache_write_long INTEGER, prompt INTEGER, cost REAL, home TEXT, seq INTEGER);
CREATE INDEX IF NOT EXISTS msgs_ts ON msgs (ts);
CREATE INDEX IF NOT EXISTS msgs_agent_ts ON msgs (agent, ts);
CREATE INDEX IF NOT EXISTS msgs_home_ts ON msgs (home, ts);
CREATE TABLE IF NOT EXISTS spans (fid TEXT, start REAL, end REAL, agent TEXT, cwd TEXT, home TEXT, seq INTEGER, PRIMARY KEY (fid, start));
CREATE INDEX IF NOT EXISTS spans_end ON spans (end);
CREATE TABLE IF NOT EXISTS links (fid TEXT, other TEXT, PRIMARY KEY (fid, other));
CREATE TABLE IF NOT EXISTS roots (cwd TEXT PRIMARY KEY, project TEXT, repo INTEGER);
"""
UPSERT = """
INSERT INTO msgs (key, fid, agent, home, seq, ts, cwd, model, input, output, cache_read, cache_write, cache_write_long, prompt, cost)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (key) DO UPDATE SET agent = excluded.agent, ts = excluded.ts,
  home = CASE WHEN excluded.seq >= COALESCE(seq, -1) THEN excluded.home ELSE home END, seq = MAX(excluded.seq, COALESCE(seq, -1)), cwd = excluded.cwd, model = excluded.model,
  input = excluded.input, output = excluded.output, cache_read = excluded.cache_read, cache_write = excluded.cache_write,
  cache_write_long = excluded.cache_write_long, prompt = excluded.prompt, cost = excluded.cost
"""


def digest(text):
    return hashlib.sha1(text.encode("utf-8", "surrogateescape")).hexdigest()[:20]


def count(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def stamp(text):
    if isinstance(text, bytes):
        text = text.decode("ascii", "replace")
    if not isinstance(text, str):
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def is_temp(cwd):
    return any((cwd + "/").startswith(root) for root in TEMP_ROOTS)


def placed(cwd, start):
    if not cwd:
        return start or ""
    if is_temp(cwd) and start and not is_temp(start):
        return start
    return cwd


def unreadable(failed, seen=0):
    return {"status": "partial" if seen else "error", "error": "unreadable", "unreadable": len(failed), "paths": failed[:NAMED_PATHS]}


class Scan:
    def __init__(self, db, budget):
        self.db = db
        self.deadline = time.monotonic() + budget
        self.committed = time.monotonic()
        self.files_read = 0
        self.bytes_read = 0
        self.pending = 0
        self.fid = None
        self.agent = None
        self.home = None
        self.seq = 0
        self.known = {r[0]: r[1:] for r in db.execute("SELECT id, size, mtime, ino, offset, state, seq FROM files")}
        saved = db.execute("SELECT value FROM meta WHERE key = 'seq'").fetchone()
        self.last = max([int(saved[0]) if saved else 0] + [r[5] for r in self.known.values() if r[5] is not None])

    def number(self, fid):
        row = self.known.get(fid)
        if row and row[5] is not None:
            return row[5]
        self.last += 1
        self.db.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('seq', ?)", (str(self.last),))
        return self.last

    def tick(self):
        if time.monotonic() - self.committed >= COMMIT_S:
            self.db.commit()
            self.committed = time.monotonic()

    def out_of_time(self):
        return time.monotonic() >= self.deadline

    def upsert(self, key, ts, cwd, model, figures, prompt, cost=None):
        self.db.execute(UPSERT, (key, self.fid, self.agent, self.home, self.seq, ts, cwd, model) + tuple(figures) + (prompt, cost))

    def shared(self, key):
        row = self.db.execute("SELECT fid FROM msgs WHERE key = ?", (key,)).fetchone()
        if row and row[0] and row[0] != self.fid:
            self.link(self.fid, row[0])

    def link(self, fid, other):
        self.db.execute("INSERT OR IGNORE INTO links (fid, other) VALUES (?, ?)", (fid, other))

    def flush(self, span):
        if span and span[1] > span[0]:
            self.db.execute("INSERT OR REPLACE INTO spans (fid, start, end, agent, home, seq, cwd) VALUES (?, ?, ?, ?, ?, ?, ?)",
                            (self.fid, span[0], span[1], self.agent, self.home, self.seq, span[2]))

    def step(self, state, ts, cwd):
        prev = state.get("prev")
        if prev is not None and ts <= prev:
            return
        state["prev"] = ts
        span = state.get("span")
        if prev is None or ts - prev > IDLE_S:
            self.flush(span)
            state["span"] = [ts, ts, cwd]
        elif span and span[2] == cwd and span[1] == prev:
            span[1] = ts
        else:
            self.flush(span)
            state["span"] = [prev, ts, cwd]

    def save(self, fid, agent, size, mtime, ino, offset, state, root=None, seq=0):
        self.known[fid] = (size, mtime, ino, offset, state, seq)
        self.db.execute("INSERT OR REPLACE INTO files (id, agent, size, mtime, ino, offset, state, root, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (fid, agent, size, mtime, ino, offset, state, root, seq))

    def file(self, agent, path, st, reader, root):
        fid = digest(path)
        row = self.known.get(fid)
        if row and row[0] == st.st_size and row[1] == st.st_mtime and row[2] == st.st_ino:
            return
        if self.out_of_time():
            self.pending += 1
            return
        self.fid, self.agent, self.seq = fid, agent, self.number(fid)
        fresh = not row or row[2] != st.st_ino or st.st_size < row[3]
        if fresh:
            self.db.execute("DELETE FROM spans WHERE fid = ?", (fid,))
        offset, state = (0, reader.start(self, path)) if fresh else (row[3], json.loads(row[4]))
        with open(path, "rb") as handle:
            handle.seek(offset)
            for line in handle:
                if not line.endswith(b"\n"):
                    break
                offset += len(line)
                reader.line(self, line, state)
        self.flush(state.get("span"))
        self.files_read += 1
        self.bytes_read += offset - (0 if fresh else row[3])
        self.save(fid, agent, st.st_size, st.st_mtime, st.st_ino, offset, json.dumps(state), root, self.seq)
        self.tick()


def line_time(line):
    i = line.find(TS_KEY)
    while i >= 0:
        if line[i - 44:i - 36] == b'"uuid":"':
            j = i + len(TS_KEY)
            return stamp(line[j:line.find(b'"', j)])
        i = line.find(TS_KEY, i + 1)
    return None


def line_cwd(line):
    i = line.rfind(CWD_KEY)
    if i < 0:
        return None
    m = STRING.match(line, i + len(CWD_KEY))
    try:
        return json.loads(b'"' + m.group(1) + b'"') if m else None
    except ValueError:
        return None


def head_cwd(path):
    try:
        with open(path, "rb") as handle:
            for n, line in enumerate(handle):
                cwd = line_cwd(line) if CWD_KEY in line else None
                if cwd or n > 200:
                    return cwd
    except OSError:
        return None
    return None


class Claude:
    @staticmethod
    def start(scan, path):
        if "/subagents/" not in path:
            return {}
        parent = path.split("/subagents/")[0] + ".jsonl"
        scan.link(scan.fid, digest(parent))
        start = head_cwd(parent)
        return {"start": start} if start else {}

    @staticmethod
    def line(scan, line, state):
        if b'"type":"assistant"' in line and b'"usage"' in line and Claude.usage(scan, line, state):
            return
        ts = line_time(line)
        if ts is None:
            return
        if "start" not in state and CWD_KEY in line:
            cwd = line_cwd(line)
            if cwd:
                state["start"] = cwd
        scan.step(state, ts, state.get("cwd") or state.get("start") or "")

    @staticmethod
    def usage(scan, line, state):
        try:
            record = json.loads(line)
        except ValueError:
            return False
        if not isinstance(record, dict) or record.get("type") != "assistant" or not isinstance(record.get("message"), dict):
            return False
        message = record["message"]
        usage = message.get("usage")
        ts = stamp(record.get("timestamp"))
        if not isinstance(usage, dict) or ts is None:
            return False
        model = message.get("model") if isinstance(message.get("model"), str) and message.get("model") else UNKNOWN_MODEL
        cwd = record.get("cwd") if isinstance(record.get("cwd"), str) else ""
        if cwd and "start" not in state:
            state["start"] = cwd
        state["cwd"] = placed(cwd, state.get("start"))
        scan.step(state, ts, state["cwd"])
        if model.startswith("<"):
            return True
        ident = "%s:%s" % (message.get("id"), record.get("requestId"))
        key = "c:" + digest(ident if message.get("id") else line.decode("utf-8", "replace"))
        scan.shared(key)
        writes = usage.get("cache_creation") if isinstance(usage.get("cache_creation"), dict) else None
        write_long = count(writes.get("ephemeral_1h_input_tokens")) if writes else 0
        write = count(writes.get("ephemeral_5m_input_tokens")) if writes else count(usage.get("cache_creation_input_tokens"))
        figures = (count(usage.get("input_tokens")), count(usage.get("output_tokens")), count(usage.get("cache_read_input_tokens")), write, write_long)
        if usage.get("speed") == "fast":
            model += " (fast)"
        scan.upsert(key, ts, state["cwd"], model, figures, figures[0] + figures[2] + figures[3] + figures[4])
        return True


def codex_figures(usage):
    if not isinstance(usage, dict):
        return None, 0
    total = count(usage.get("input_tokens"))
    cached = count(usage.get("cached_input_tokens"))
    written = count(usage.get("cache_write_input_tokens"))
    return (max(total - cached - written, 0), count(usage.get("output_tokens")), cached, written, 0), total


class Codex:
    @staticmethod
    def start(scan, path):
        return {}

    @staticmethod
    def line(scan, line, state):
        ts = stamp(line[14:line.find(b'"', 14)]) if line.startswith(b'{"timestamp":"') else None
        if any(word in line for word in (b"token_usage_record", b"token_count", b"turn_context", b"session_meta")):
            Codex.event(scan, line, state, ts)
        if ts is not None:
            scan.step(state, ts, placed(state.get("cwd", ""), state.get("start")))

    @staticmethod
    def event(scan, line, state, ts):
        try:
            record = json.loads(line)
        except ValueError:
            return
        payload = record.get("payload") if isinstance(record, dict) else None
        if not isinstance(payload, dict) or ts is None:
            return
        kind = record.get("type")
        cwd = placed(state.get("cwd", ""), state.get("start"))
        if kind in ("session_meta", "turn_context"):
            if isinstance(payload.get("cwd"), str) and payload["cwd"]:
                state.setdefault("start", payload["cwd"])
                state["cwd"] = payload["cwd"]
            if isinstance(payload.get("model"), str) and payload["model"]:
                state["model"] = payload["model"]
            return
        if kind == "token_usage_record":
            figures, prompt = codex_figures(payload.get("usage"))
            if not figures:
                return
            state["records"] = True
            model = payload.get("model") if isinstance(payload.get("model"), str) and payload.get("model") else state.get("model", UNKNOWN_MODEL)
            ident = payload.get("response_id") or "%s:%s" % (record.get("timestamp"), json.dumps(payload.get("thread_token_usage"), sort_keys=True))
            key = "x:" + digest(str(ident))
            scan.shared(key)
            scan.upsert(key, ts, cwd, model, figures, prompt)
            return
        if kind != "event_msg" or payload.get("type") != "token_count" or state.get("records"):
            return
        info = payload.get("info")
        total = info.get("total_token_usage") if isinstance(info, dict) else None
        figures, prompt = codex_figures(info.get("last_token_usage")) if isinstance(info, dict) else (None, 0)
        if not isinstance(total, dict) or not figures:
            return
        running = digest(json.dumps(total, sort_keys=True))
        if running == state.get("total"):
            return
        state["total"] = running
        key = "x:" + digest("%s:%s" % (record.get("timestamp"), running))
        scan.shared(key)
        scan.upsert(key, ts, cwd, state.get("model", UNKNOWN_MODEL), figures, prompt)


def walk(root, keep, failed):
    try:
        entries = sorted(os.scandir(root), key=lambda e: e.name)
    except OSError:
        failed.append(root)
        return
    for entry in entries:
        try:
            if entry.is_dir(follow_symlinks=False):
                yield from walk(entry.path, keep, failed)
            elif keep(entry.name) and entry.is_file():
                yield entry.path, entry.stat()
        except OSError:
            failed.append(entry.path)


def present(path, failed):
    try:
        return stat.S_ISDIR(os.stat(path).st_mode)
    except FileNotFoundError:
        return False
    except OSError:
        failed.append(path)
        return False


def homes(home, base, env, failed):
    found = [os.path.join(home, base)]
    try:
        found += [os.path.join(home, n) for n in sorted(os.listdir(home)) if n.startswith(base + "-")]
    except OSError:
        failed.append(os.path.realpath(home))
    if os.environ.get(env):
        found.append(os.environ[env])
    unique = {}
    for path in found:
        real = os.path.realpath(path)
        if real in unique:
            if path not in unique[real]:
                unique[real].append(path)
        elif present(real, failed):
            unique[real] = [path]
    return list(unique.items())


def saved_older(db, agent, since):
    return db.execute("SELECT 1 FROM msgs WHERE agent = ? AND ts < ? LIMIT 1", (agent, since)).fetchone() is not None


def home_older(db, agent, since, home):
    return db.execute("SELECT 1 FROM msgs WHERE home IS ? AND ts < ? AND agent = ? LIMIT 1", (home or None, since, agent)).fetchone() is not None


def scan_logs(scan, agent, homes, subs, keep, reader, since, failed):
    seen = 0
    aged = False
    listed = set()
    full = set()
    found = []
    for home, names in homes:
        scan.home = home
        home_aged = False
        lost = False
        for root in (os.path.join(home, sub) for sub in subs):
            missed = []
            if not present(root, missed):
                failed.extend(missed)
                lost = lost or bool(missed)
                continue
            place = digest(root)
            for path, st in walk(root, keep, missed):
                seen += 1
                fid = digest(path)
                listed.add(fid)
                if st.st_mtime < since:
                    aged = home_aged = True
                    continue
                try:
                    scan.file(agent, path, st, reader, place)
                except OSError:
                    failed.append(path)
                    lost = True
            failed.extend(missed)
            if missed:
                lost = True
            else:
                full.add(place)
        older = home_aged or home_older(scan.db, agent, since, home)
        found.append({"agent": agent, "home": home, "names": names, "older": True if older else None if lost else False})
    rows = scan.db.execute("SELECT id, mtime, root FROM files WHERE agent = ?", (agent,))
    gone = [(fid,) for (fid, mtime, place) in rows if fid not in listed and mtime >= since and place in full]
    scan.db.executemany("DELETE FROM files WHERE id = ?", gone)
    older = aged or saved_older(scan.db, agent, since)
    if failed:
        return dict(unreadable(failed, seen), files=seen, older=True if older else None), found
    return {"status": "found" if seen else "none", "files": seen, "older": older}, found


def snapshot(path, work):
    os.makedirs(work, mode=0o700)
    copy = os.path.join(work, "opencode.db")
    shutil.copyfile(path, copy)
    if os.path.isfile(path + "-wal"):
        shutil.copyfile(path + "-wal", copy + "-wal")
    db = sqlite3.connect(copy)
    db.execute("SELECT count(*) FROM sqlite_master").fetchone()
    return db


def opencode_message(raw):
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    tokens = data.get("tokens") if isinstance(data.get("tokens"), dict) else {}
    cache = tokens.get("cache") if isinstance(tokens.get("cache"), dict) else {}
    model = data.get("model")
    model = model.get("id") if isinstance(model, dict) else model
    cost = data.get("cost")
    recorded = isinstance(cost, (int, float)) and not isinstance(cost, bool) and cost > 0
    figures = (count(tokens.get("input")), count(tokens.get("output")) + count(tokens.get("reasoning")), count(cache.get("read")), count(cache.get("write")), 0)
    return model if isinstance(model, str) and model else UNKNOWN_MODEL, figures, float(cost) if recorded else None


def opencode_home(data_home):
    return os.path.join(os.path.realpath(data_home), "opencode")


def scan_opencode(scan, data_home, work):
    path = os.path.join(opencode_home(data_home), "opencode.db")
    try:
        os.stat(path)
    except FileNotFoundError:
        return {"status": "none"}
    except OSError:
        return unreadable([path])
    if scan.out_of_time():
        scan.pending += 1
        return {"status": "pending"}
    fid = digest(path)
    row = scan.known.get(fid)
    mark = row[3] if row else -1
    try:
        sign = json.dumps([[st.st_size, st.st_mtime] for st in (os.stat(f) for f in (path, path + "-wal") if os.path.isfile(f))])
    except OSError:
        return unreadable([path])
    if row and row[4] == sign:
        return {"status": "found", "messages": 0}
    try:
        db = snapshot(path, work)
    except (OSError, sqlite3.Error):
        shutil.rmtree(work, ignore_errors=True)
        return {"status": "error", "error": "opencode-unreadable", "paths": [path]}
    try:
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        if not {"session_v2", "session_message"} <= tables:
            return {"status": "error", "error": "opencode-unknown-form", "paths": [path]}
        rows = db.execute("SELECT m.id, m.session_id, m.type, m.time_created, m.time_updated, CASE WHEN m.type = 'assistant' THEN m.data END, s.directory "
                          "FROM session_message m LEFT JOIN session_v2 s ON s.id = m.session_id WHERE m.time_updated > ? "
                          "ORDER BY m.session_id, m.time_created, m.id", (mark,)).fetchall()
        sessions = {}
        counted = 0
        scan.agent = "opencode"
        scan.home = opencode_home(data_home)
        scan.seq = 0
        for mid, sid, kind, created, updated, raw, folder in rows:
            if not isinstance(created, (int, float)) or not isinstance(updated, (int, float)):
                continue
            scan.fid = digest("opencode-session:%s:%s" % (path, sid))
            if scan.fid not in sessions:
                saved = scan.known.get(scan.fid)
                sessions[scan.fid] = json.loads(saved[4]) if saved else {}
            state = sessions[scan.fid]
            ts = created / 1000
            mark = max(mark, updated)
            folder = folder if isinstance(folder, str) else ""
            scan.step(state, ts, folder)
            message = opencode_message(raw) if kind == "assistant" else None
            if message:
                model, figures, cost = message
                scan.upsert("o:" + digest(str(mid)), ts, folder, model, figures, figures[0] + figures[2] + figures[3], cost)
                counted += 1
        for sfid, state in sessions.items():
            scan.fid = sfid
            scan.flush(state.get("span"))
            scan.save(sfid, "opencode-session", 0, 0, 0, 0, json.dumps(state))
        scan.save(fid, "opencode", 0, 0, 0, mark, sign)
        return {"status": "found", "messages": counted}
    except sqlite3.Error:
        return {"status": "error", "error": "opencode-unreadable", "paths": [path]}
    finally:
        db.close()
        shutil.rmtree(work, ignore_errors=True)


def git_root(folder):
    path = folder
    while True:
        dot = os.path.join(path, ".git")
        if os.path.isdir(dot):
            return path
        if os.path.isfile(dot):
            try:
                with open(dot) as handle:
                    text = handle.read().strip()
            except OSError:
                return path
            if not text.startswith("gitdir:"):
                return path
            gitdir = os.path.normpath(os.path.join(path, text[7:].strip()))
            try:
                with open(os.path.join(gitdir, "commondir")) as handle:
                    common = os.path.normpath(os.path.join(gitdir, handle.read().strip()))
            except OSError:
                return path
            return os.path.dirname(common) if os.path.basename(common) == ".git" else common
        parent = os.path.dirname(path)
        if parent == path:
            return None
        path = parent


def grouped(path, home):
    if path == home or path.startswith(home + "/"):
        parts = [p for p in path[len(home):].split("/") if p][:2]
        return os.path.join(home, *parts)
    parts = [p for p in path.split("/") if p][:2]
    return "/" + "/".join(parts)


def resolver(db, home):
    sticky = {cwd: (project, bool(repo)) for cwd, project, repo in db.execute("SELECT cwd, project, repo FROM roots")}
    names = {}

    def remember(project):
        names.setdefault(os.path.basename(project), set()).add(project)

    for project, repo in sticky.values():
        if repo:
            remember(project)

    def repo_of(folder):
        root = git_root(folder)
        return root if root and root != home else None

    def by_name(name, fallback):
        found = names.get(name, set())
        return next(iter(found)) if len(found) == 1 else fallback

    def resolve(cwd):
        if not cwd:
            return ""
        if cwd in sticky:
            project, repo = sticky[cwd]
            return project if repo else grouped(project, home)
        if os.path.isdir(cwd):
            root = repo_of(cwd)
            sticky[cwd] = (root or cwd, bool(root))
            db.execute("INSERT OR REPLACE INTO roots (cwd, project, repo) VALUES (?, ?, ?)", (cwd, root or cwd, 1 if root else 0))
            if root:
                remember(root)
                return root
            return grouped(cwd, home)
        nested = re.match(r"^(.+?)/\.(?:claude/)?worktrees/[^/]+", cwd)
        if nested:
            return resolve(nested.group(1))
        codex = re.match(r"^(.*/\.codex/worktrees/[^/]+/([^/]+))", cwd)
        if codex:
            return by_name(codex.group(2), codex.group(1))
        conventional = re.match(r"^(.*/worktrees/([^/]+))/[^/]+", cwd)
        if conventional:
            return by_name(conventional.group(2), conventional.group(1))
        parent = os.path.dirname(cwd)
        while parent and parent != os.path.dirname(parent) and not os.path.isdir(parent):
            parent = os.path.dirname(parent)
        inside = repo_of(parent) if parent and os.path.isdir(parent) else None
        return inside or grouped(cwd, home)

    def warm(cwds):
        for cwd in sorted(set(cwds), key=lambda c: (not os.path.isdir(c), c)):
            resolve(cwd)

    resolve.warm = warm
    return resolve


def normal(model):
    return re.sub(r"-\d{8}$", "", re.sub(r"\[[^\]]*\]$", "", model))


def figures(db, since, limits, resolve):
    db.execute("CREATE TEMP TABLE IF NOT EXISTS limits (model TEXT PRIMARY KEY, tokens INTEGER)")
    db.execute("DELETE FROM temp.limits")
    for (model,) in db.execute("SELECT DISTINCT model FROM msgs WHERE ts >= ?", (since,)).fetchall():
        if normal(model) in limits:
            db.execute("INSERT INTO temp.limits VALUES (?, ?)", (model, limits[normal(model)]))
    query = ("SELECT date(m.ts, 'unixepoch', 'localtime'), m.agent, m.home, m.cwd, m.model, m.cost IS NOT NULL, l.tokens IS NOT NULL AND m.prompt > l.tokens, "
             "SUM(m.input), SUM(m.output), SUM(m.cache_read), SUM(m.cache_write), SUM(m.cache_write_long), COUNT(*), SUM(m.cost) "
             "FROM msgs m LEFT JOIN temp.limits l ON l.model = m.model WHERE m.ts >= ? GROUP BY 1, 2, 3, 4, 5, 6, 7")
    rows = db.execute(query, (since,)).fetchall()
    resolve.warm(r[3] for r in rows)
    merged = {}
    for day, agent, home, cwd, model, recorded, long, tin, tout, tread, write, write_long, n, cost in rows:
        name = model + " (long)" if long else model
        key = (day, agent, home or "", resolve(cwd), name, recorded)
        row = merged.setdefault(key, {"day": day, "agent": agent, "home": key[2], "project": key[3], "model": name, "input": 0, "output": 0, "cacheRead": 0,
                                      "cacheWrite": 0, "cacheWriteLong": 0, "messages": 0, "recordedCost": 0.0 if recorded else None})
        for field, value in (("input", tin), ("output", tout), ("cacheRead", tread), ("cacheWrite", write), ("cacheWriteLong", write_long), ("messages", n)):
            row[field] += value
        if recorded:
            row["recordedCost"] = round(row["recordedCost"] + cost, 6)
    return sorted(merged.values(), key=lambda r: (r["day"], r["agent"], r["home"], r["project"], r["model"], r["recordedCost"] is None))


def by_day(start, end):
    while start < end:
        day = datetime.fromtimestamp(start).date()
        midnight = time.mktime((day + timedelta(days=1)).timetuple())
        cut = min(end, midnight)
        yield day.isoformat(), cut - start
        start = cut


def worktime(db, since, resolve):
    parents = {}

    def root(fid):
        while parents.get(fid, fid) != fid:
            parents[fid] = parents.get(parents[fid], parents[fid])
            fid = parents[fid]
        return fid

    for fid, other in db.execute("SELECT fid, other FROM links"):
        a, b = root(fid), root(other)
        if a != b:
            parents[max(a, b)] = min(a, b)

    groups = {}
    for fid, start, end, agent, home, seq, cwd in db.execute("SELECT fid, start, end, agent, home, seq, cwd FROM spans WHERE end > ?", (since,)):
        groups.setdefault(root(fid), []).append((max(start, since), -(-1 if seq is None else seq), end, agent, home or "", cwd))
    resolve.warm(span[5] for spans in groups.values() for span in spans)
    totals = {}
    for spans in groups.values():
        spans.sort()
        covered = float("-inf")
        for start, _, end, agent, home, cwd in spans:
            if end <= covered:
                continue
            start, covered = max(start, covered), end
            for day, secs in by_day(start, end):
                key = (day, agent, home, resolve(cwd))
                totals[key] = totals.get(key, 0.0) + secs
    return [{"day": d, "agent": a, "home": h, "project": p, "seconds": round(s, 1)} for (d, a, h, p), s in sorted(totals.items())]


def grow(db):
    for table, columns in GROWN:
        have = {r[1] for r in db.execute("PRAGMA table_info(%s)" % table)}
        for name, kind in columns:
            if name not in have:
                db.execute("ALTER TABLE %s ADD COLUMN %s %s" % (table, name, kind))


def place_saved(db, places, opencode):
    db.execute("UPDATE files SET seq = rowid WHERE seq IS NULL")
    for root, home in places:
        for table in ("msgs", "spans"):
            db.execute("UPDATE %s SET home = ?, seq = (SELECT seq FROM files WHERE id = %s.fid) WHERE home IS NULL AND fid IN (SELECT id FROM files WHERE root = ?)"
                       % (table, table), (home, root))
    for table in ("msgs", "spans"):
        db.execute("UPDATE %s SET home = ?, seq = 0 WHERE home IS NULL AND agent = 'opencode'" % table, (opencode,))
    roots = [root for root, _ in places]
    unplaced = " AND root NOT IN (%s)" % ",".join("?" * len(roots)) if roots else ""
    db.execute("UPDATE files SET ino = -1 WHERE agent IN ('claude', 'codex')" + unplaced, roots)


def unlisted(db, since, found):
    listed = {(h["agent"], h["home"]) for h in found}
    rows = db.execute("SELECT agent, COALESCE(home, '') FROM msgs WHERE ts >= ? UNION SELECT agent, COALESCE(home, '') FROM spans WHERE end > ?", (since, since))
    return [{"agent": agent, "home": place, "names": [], "older": home_older(db, agent, since, place)} for agent, place in sorted(set(rows) - listed)]


def arguments(argv):
    options = {"since": None, "cache": None, "budget": "240", "limit": "280", "long": "{}"}
    for i in range(0, len(argv) - 1, 2):
        if argv[i].startswith("--") and argv[i][2:] in options:
            options[argv[i][2:]] = argv[i + 1]
    return options


def answer(result):
    OUTPUT.acquire()
    sys.stdout.write(json.dumps(result, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def guard(limit, work):
    def stop():
        shutil.rmtree(work, ignore_errors=True)
        if OUTPUT.acquire(timeout=5):
            sys.stdout.write(json.dumps({"version": VERSION, "ok": False, "error": "time-up"}, separators=(",", ":")) + "\n")
            sys.stdout.flush()
        os._exit(0)

    timer = threading.Timer(limit, stop)
    timer.daemon = True
    timer.start()
    signal.alarm(math.ceil(limit) + 5)


def private_folder(folder):
    os.makedirs(folder, mode=0o700, exist_ok=True)
    os.chmod(folder, 0o700)
    for name in os.listdir(folder):
        path = os.path.join(folder, name)
        if os.path.isfile(path) and not os.path.islink(path):
            os.chmod(path, 0o600)


def main(argv):
    options = arguments(argv)
    home = os.path.expanduser("~")
    cache = options["cache"] or os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.join(home, ".cache"), "herdr-usage", "scan.sqlite")
    try:
        start = datetime.strptime(options["since"], "%Y-%m-%d") if options["since"] else datetime.combine(date.today(), datetime.min.time()) - timedelta(days=90)
        budget = float(options["budget"])
        limit = float(options["limit"])
        if not 0 < limit < 3600:
            raise ValueError
        limits = json.loads(options["long"])
        if not isinstance(limits, dict) or not all(isinstance(v, int) for v in limits.values()):
            raise ValueError
    except ValueError:
        return {"version": VERSION, "ok": False, "error": "bad-arguments"}
    since = time.mktime(start.timetuple())
    os.umask(0o077)
    private_folder(os.path.dirname(cache))
    lock = open(cache + ".lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return {"version": VERSION, "ok": False, "error": "busy"}
    began = time.monotonic()
    work = cache + ".opencode"
    guard(limit, work)
    shutil.rmtree(work, ignore_errors=True)
    db = sqlite3.connect(cache)
    db.execute("PRAGMA journal_mode = WAL")
    db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    known = db.execute("SELECT value FROM meta WHERE key = 'version'").fetchone()
    if known and known[0] not in (str(STATE), str(KEPT)):
        db.executescript("".join("DROP TABLE IF EXISTS %s;" % t for t in ("files", "msgs", "spans", "groups", "links", "roots")))
    upgrading = bool(known) and known[0] == str(KEPT)
    if upgrading:
        grow(db)
    db.executescript(SCHEMA)
    claude_failed, codex_failed = [], []
    claude = homes(home, ".claude", "CLAUDE_CONFIG_DIR", claude_failed)
    codex = homes(home, ".codex", "CODEX_HOME", codex_failed)
    data_home = os.environ.get("XDG_DATA_HOME") or os.path.join(home, ".local", "share")
    if upgrading:
        place_saved(db, [(digest(os.path.join(h, sub)), h) for found, subs in ((claude, CLAUDE_SUBS), (codex, CODEX_SUBS)) for h, _ in found for sub in subs], opencode_home(data_home))
    db.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('version', ?)", (str(STATE),))
    db.commit()
    scan = Scan(db, budget)
    agents = {}
    agents["claude"], claude_homes = scan_logs(scan, "claude", claude, CLAUDE_SUBS, lambda n: n.endswith(".jsonl"), Claude, since, claude_failed)
    agents["codex"], codex_homes = scan_logs(scan, "codex", codex, CODEX_SUBS, lambda n: n.startswith("rollout-") and n.endswith(".jsonl"), Codex, since, codex_failed)
    agents["opencode"] = scan_opencode(scan, data_home, work)
    found = claude_homes + codex_homes
    if agents["opencode"]["status"] in ("found", "none"):
        agents["opencode"]["older"] = saved_older(db, "opencode", since)
    if agents["opencode"]["status"] == "found":
        place = opencode_home(data_home)
        found.append({"agent": "opencode", "home": place, "names": [os.path.join(data_home, "opencode")], "older": home_older(db, "opencode", since, place)})
    found += unlisted(db, since, found)
    db.commit()
    resolve = resolver(db, home)
    rows = figures(db, since, limits, resolve)
    spent = worktime(db, since, resolve)
    db.commit()
    db.close()
    private_folder(os.path.dirname(cache))
    return {
        "version": VERSION, "ok": True, "host": socket.gethostname(), "since": start.strftime("%Y-%m-%d"),
        "complete": scan.pending == 0 and all(a["status"] in ("found", "none") for a in agents.values()), "agents": agents, "homes": found, "rows": rows, "time": spent,
        "stats": {"filesRead": scan.files_read, "bytesRead": scan.bytes_read, "pending": scan.pending, "ms": round((time.monotonic() - began) * 1000)},
    }


if __name__ == "__main__":
    try:
        os.nice(19)
    except OSError:
        pass
    answer(main(sys.argv[1:]))
