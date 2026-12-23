import fcntl
import hashlib
import json
import os
import re
import shutil
import socket
import sqlite3
import sys
import time
from datetime import datetime, timedelta

VERSION = 1
IDLE_S = 300
COMMIT_S = 2.0
TEMP_ROOTS = ("/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/")
SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, agent TEXT, size INTEGER, mtime REAL, ino INTEGER, offset INTEGER, state TEXT);
CREATE TABLE IF NOT EXISTS msgs (key TEXT PRIMARY KEY, agent TEXT, ts REAL, cwd TEXT, model TEXT,
  input INTEGER, output INTEGER, cache_read INTEGER, cache_write INTEGER, cache_write_long INTEGER, secs REAL, cost REAL);
CREATE INDEX IF NOT EXISTS msgs_ts ON msgs (ts);
CREATE TABLE IF NOT EXISTS roots (cwd TEXT PRIMARY KEY, project TEXT);
"""
UPSERT = """
INSERT INTO msgs (key, agent, ts, cwd, model, input, output, cache_read, cache_write, cache_write_long, secs, cost)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (key) DO UPDATE SET agent = excluded.agent, ts = excluded.ts, cwd = excluded.cwd, model = excluded.model,
  input = excluded.input, output = excluded.output, cache_read = excluded.cache_read,
  cache_write = excluded.cache_write, cache_write_long = excluded.cache_write_long,
  secs = MAX(msgs.secs, excluded.secs), cost = excluded.cost
"""


def digest(text):
    return hashlib.sha1(text.encode("utf-8", "surrogateescape")).hexdigest()[:20]


def count(value):
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def stamp(text):
    if not isinstance(text, str):
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def is_temp(cwd):
    return any((cwd + "/").startswith(root) for root in TEMP_ROOTS)


def gap(state, ts):
    prev = state.get("prev")
    state["prev"] = ts if prev is None else max(prev, ts)
    if prev is None:
        return 0.0
    step = ts - prev
    return step if 0 < step <= IDLE_S else 0.0


class Scan:
    def __init__(self, db, budget):
        self.db = db
        self.deadline = time.monotonic() + budget
        self.committed = time.monotonic()
        self.files_read = 0
        self.bytes_read = 0
        self.pending = 0
        self.known = {r[0]: r[1:] for r in db.execute("SELECT id, size, mtime, ino, offset, state FROM files")}

    def tick(self):
        if time.monotonic() - self.committed >= COMMIT_S:
            self.db.commit()
            self.committed = time.monotonic()

    def out_of_time(self):
        return time.monotonic() >= self.deadline

    def upsert(self, key, agent, ts, cwd, model, figures, secs, cost=None):
        self.db.execute(UPSERT, (key, agent, ts, cwd, model, figures[0], figures[1], figures[2], figures[3], figures[4], secs, cost))

    def file(self, agent, path, st, reader):
        fid = digest(path)
        row = self.known.get(fid)
        if row and row[0] == st.st_size and row[1] == st.st_mtime and row[2] == st.st_ino:
            return
        if self.out_of_time():
            self.pending += 1
            return
        fresh = not row or row[2] != st.st_ino or st.st_size < row[3]
        offset, state = (0, {}) if fresh else (row[3], json.loads(row[4]))
        with open(path, "rb") as handle:
            handle.seek(offset)
            for line in handle:
                if not line.endswith(b"\n"):
                    break
                offset += len(line)
                reader(self, line, state)
        self.files_read += 1
        self.bytes_read += offset - (0 if fresh else row[3])
        self.db.execute("INSERT OR REPLACE INTO files (id, agent, size, mtime, ino, offset, state) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (fid, agent, st.st_size, st.st_mtime, st.st_ino, offset, json.dumps(state)))
        self.tick()


def claude_line(scan, line, state):
    if b'"type":"assistant"' not in line or b'"usage"' not in line:
        return
    try:
        record = json.loads(line)
    except ValueError:
        return
    if not isinstance(record, dict):
        return
    message = record.get("message")
    if record.get("type") != "assistant" or not isinstance(message, dict):
        return
    usage = message.get("usage")
    model = message.get("model")
    ts = stamp(record.get("timestamp"))
    if not isinstance(usage, dict) or not isinstance(model, str) or model.startswith("<") or ts is None:
        return
    cwd = record.get("cwd") if isinstance(record.get("cwd"), str) else ""
    if cwd and not is_temp(cwd) and "base" not in state:
        state["base"] = cwd
    if is_temp(cwd) and "base" in state:
        cwd = state["base"]
    ident = "%s:%s" % (message.get("id"), record.get("requestId"))
    key = "c:" + digest(ident if message.get("id") else line.decode("utf-8", "replace"))
    step = gap(state, ts)
    secs = state.get("secs", 0.0) + step if state.get("key") == key else step
    state["key"], state["secs"] = key, secs
    writes = usage.get("cache_creation") if isinstance(usage.get("cache_creation"), dict) else None
    write_1h = count(writes.get("ephemeral_1h_input_tokens")) if writes else 0
    write_5m = count(writes.get("ephemeral_5m_input_tokens")) if writes else count(usage.get("cache_creation_input_tokens"))
    if usage.get("speed") == "fast":
        model += " (fast)"
    scan.upsert(key, "claude", ts, cwd, model,
                (count(usage.get("input_tokens")), count(usage.get("output_tokens")), count(usage.get("cache_read_input_tokens")), write_5m, write_1h), secs)


def codex_figures(usage):
    if not isinstance(usage, dict):
        return None
    cached = count(usage.get("cached_input_tokens"))
    written = count(usage.get("cache_write_input_tokens"))
    return (max(count(usage.get("input_tokens")) - cached - written, 0), count(usage.get("output_tokens")), cached, written, 0)


def codex_line(scan, line, state):
    if not any(word in line for word in (b"token_usage_record", b"token_count", b"turn_context", b"session_meta")):
        return
    try:
        record = json.loads(line)
    except ValueError:
        return
    payload = record.get("payload") if isinstance(record, dict) else None
    if not isinstance(payload, dict):
        return
    kind = record.get("type")
    ts = stamp(record.get("timestamp"))
    if kind in ("session_meta", "turn_context"):
        if isinstance(payload.get("cwd"), str) and (kind == "turn_context" or "cwd" not in state):
            state["cwd"] = payload["cwd"]
        if isinstance(payload.get("model"), str):
            state["model"] = payload["model"]
        return
    if ts is None:
        return
    if kind == "token_usage_record":
        figures = codex_figures(payload.get("usage"))
        model = payload.get("model") if isinstance(payload.get("model"), str) else state.get("model")
        if not figures or not model:
            return
        state["records"] = True
        ident = payload.get("response_id") or "%s:%s" % (record.get("timestamp"), json.dumps(payload.get("thread_token_usage"), sort_keys=True))
        scan.upsert("x:" + digest(str(ident)), "codex", ts, state.get("cwd", ""), model, figures, gap(state, ts))
        return
    if kind != "event_msg" or payload.get("type") != "token_count" or state.get("records"):
        return
    info = payload.get("info")
    total = info.get("total_token_usage") if isinstance(info, dict) else None
    figures = codex_figures(info.get("last_token_usage")) if isinstance(info, dict) else None
    if not isinstance(total, dict) or not figures or not state.get("model"):
        return
    running = json.dumps(total, sort_keys=True)
    if running == state.get("total"):
        return
    state["total"] = running
    scan.upsert("x:" + digest("%s:%s" % (record.get("timestamp"), running)), "codex", ts, state.get("cwd", ""), state["model"], figures, gap(state, ts))


def walk(root, keep):
    try:
        entries = sorted(os.scandir(root), key=lambda e: e.name)
    except OSError:
        return
    for entry in entries:
        try:
            if entry.is_dir(follow_symlinks=False):
                yield from walk(entry.path, keep)
            elif keep(entry.name) and entry.is_file():
                yield entry.path, entry.stat()
        except OSError:
            continue


def homes(home, base, env):
    found = [os.path.join(home, base)]
    try:
        found += [os.path.join(home, n) for n in sorted(os.listdir(home)) if n.startswith(base + "-")]
    except OSError:
        pass
    if os.environ.get(env):
        found.append(os.environ[env])
    unique = []
    for path in found:
        real = os.path.realpath(path)
        if os.path.isdir(real) and real not in unique:
            unique.append(real)
    return unique


def scan_logs(scan, agent, roots, keep, reader, since):
    seen = 0
    listed = set()
    for root in roots:
        if not os.path.isdir(root):
            continue
        for path, st in walk(root, keep):
            seen += 1
            listed.add(digest(path))
            if st.st_mtime < since:
                continue
            try:
                scan.file(agent, path, st, reader)
            except OSError:
                continue
    gone = [fid for (fid, mtime) in scan.db.execute("SELECT id, mtime FROM files WHERE agent = ?", (agent,)) if fid not in listed and mtime >= since]
    scan.db.executemany("DELETE FROM files WHERE id = ?", [(fid,) for fid in gone])
    return seen


def opencode_model(raw):
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return raw if isinstance(raw, str) and raw else None
    if isinstance(value, dict) and isinstance(value.get("id"), str):
        return value["id"]
    return raw if isinstance(raw, str) and raw else None


def snapshot(path, work):
    shutil.rmtree(work, ignore_errors=True)
    os.makedirs(work)
    copy = os.path.join(work, "opencode.db")
    shutil.copyfile(path, copy)
    if os.path.isfile(path + "-wal"):
        shutil.copyfile(path + "-wal", copy + "-wal")
    return sqlite3.connect(copy)


def scan_opencode(scan, data_home, work):
    path = os.path.join(data_home, "opencode", "opencode.db")
    if not os.path.isfile(path):
        return {"status": "none"}
    fid = digest(path)
    row = scan.db.execute("SELECT offset, state FROM files WHERE id = ?", (fid,)).fetchone()
    mark = row[0] if row else -1
    sign = json.dumps([[st.st_size, st.st_mtime] for st in (os.stat(f) for f in (path, path + "-wal") if os.path.isfile(f))])
    if row and row[1] == sign:
        return {"status": "found", "sessions": 0}
    try:
        db = snapshot(path, work)
    except (OSError, sqlite3.Error):
        shutil.rmtree(work, ignore_errors=True)
        return {"status": "error", "error": "OpenCode's database could not be read"}
    try:
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        if "session_v2" not in tables:
            return {"status": "error", "error": "OpenCode's database has a form the scan does not know"}
        sessions = db.execute("SELECT id, directory, model, cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, time_updated "
                              "FROM session_v2 WHERE time_updated > ? ORDER BY time_updated", (mark,)).fetchall()
        for sid, folder, raw, cost, tin, tout, treason, tread, twrite, updated in sessions:
            model = opencode_model(raw)
            if not model or not isinstance(updated, (int, float)):
                continue
            secs, prev = 0.0, None
            if "session_message" in tables:
                for (created,) in db.execute("SELECT time_created FROM session_message WHERE session_id = ? ORDER BY time_created", (sid,)):
                    if prev is not None and 0 < (created - prev) / 1000 <= IDLE_S:
                        secs += (created - prev) / 1000
                    prev = created
            figures = (count(tin), count(tout) + count(treason), count(tread), count(twrite), 0)
            scan.upsert("o:" + digest(str(sid)), "opencode", updated / 1000, folder if isinstance(folder, str) else "", model, figures, secs,
                        float(cost) if isinstance(cost, (int, float)) else None)
            mark = max(mark, updated)
        scan.db.execute("INSERT OR REPLACE INTO files (id, agent, size, mtime, ino, offset, state) VALUES (?, 'opencode', 0, 0, 0, ?, ?)", (fid, mark, sign))
        return {"status": "found", "sessions": len(sessions)}
    except sqlite3.Error:
        return {"status": "error", "error": "OpenCode's database could not be read"}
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


def resolver(db):
    sticky = dict(db.execute("SELECT cwd, project FROM roots"))
    names = {}
    for project in sticky.values():
        names.setdefault(os.path.basename(project), project)

    def by_name(name, fallback):
        return names.get(name, fallback)

    def resolve(cwd):
        if not cwd:
            return ""
        if cwd in sticky:
            return sticky[cwd]
        if os.path.isdir(cwd):
            project = git_root(cwd) or cwd
            sticky[cwd] = project
            names.setdefault(os.path.basename(project), project)
            db.execute("INSERT OR REPLACE INTO roots (cwd, project) VALUES (?, ?)", (cwd, project))
            return project
        nested = re.match(r"^(.+?)/\.(?:claude/)?worktrees/[^/]+", cwd)
        if nested:
            return resolve(nested.group(1))
        codex = re.match(r"^.*/\.codex/worktrees/[^/]+/([^/]+)", cwd)
        if codex:
            return by_name(codex.group(1), cwd)
        conventional = re.match(r"^(.*/worktrees/([^/]+))/[^/]+", cwd)
        if conventional:
            return by_name(conventional.group(2), conventional.group(1))
        parent = os.path.dirname(cwd)
        while parent and parent != os.path.dirname(parent) and not os.path.isdir(parent):
            parent = os.path.dirname(parent)
        inside = git_root(parent) if parent and os.path.isdir(parent) else None
        return inside if inside and inside != os.path.expanduser("~") else cwd

    return resolve


def figures(db, since):
    query = ("SELECT date(ts, 'unixepoch', 'localtime'), agent, cwd, model, SUM(input), SUM(output), SUM(cache_read), "
             "SUM(cache_write), SUM(cache_write_long), SUM(secs), COUNT(*), SUM(cost) FROM msgs WHERE ts >= ? GROUP BY 1, 2, 3, 4")
    rows = db.execute(query, (since,)).fetchall()
    resolve = resolver(db)
    for cwd in sorted({r[2] for r in rows}, key=lambda c: (not os.path.isdir(c), c)):
        resolve(cwd)
    merged = {}
    for day, agent, cwd, model, tin, tout, tread, w5, w1, secs, n, cost in rows:
        key = (day, agent, resolve(cwd), model)
        row = merged.setdefault(key, {"day": day, "agent": agent, "project": key[2], "model": model, "input": 0, "output": 0,
                                      "cacheRead": 0, "cacheWrite": 0, "cacheWriteLong": 0, "seconds": 0.0, "messages": 0, "recordedCost": None})
        for name, value in (("input", tin), ("output", tout), ("cacheRead", tread), ("cacheWrite", w5), ("cacheWriteLong", w1), ("messages", n)):
            row[name] += value
        row["seconds"] = round(row["seconds"] + secs, 1)
        if cost is not None:
            row["recordedCost"] = round((row["recordedCost"] or 0) + cost, 6)
    return sorted(merged.values(), key=lambda r: (r["day"], r["agent"], r["project"], r["model"]))


def arguments(argv):
    options = {"since": None, "cache": None, "budget": "240"}
    for i in range(0, len(argv) - 1, 2):
        if argv[i].startswith("--") and argv[i][2:] in options:
            options[argv[i][2:]] = argv[i + 1]
    return options


def main(argv):
    options = arguments(argv)
    home = os.path.expanduser("~")
    cache = options["cache"] or os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.join(home, ".cache"), "herdr-usage", "scan.sqlite")
    try:
        start = datetime.strptime(options["since"], "%Y-%m-%d") if options["since"] else datetime.now().replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=90)
        budget = float(options["budget"])
    except ValueError:
        return {"version": VERSION, "ok": False, "error": "bad-arguments"}
    since = time.mktime(start.timetuple())
    os.makedirs(os.path.dirname(cache), exist_ok=True)
    lock = open(cache + ".lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        return {"version": VERSION, "ok": False, "error": "busy"}
    began = time.monotonic()
    db = sqlite3.connect(cache)
    db.execute("PRAGMA journal_mode = WAL")
    db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    known = db.execute("SELECT value FROM meta WHERE key = 'version'").fetchone()
    if known and known[0] != str(VERSION):
        db.executescript("DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS msgs; DROP TABLE IF EXISTS roots;")
    db.executescript(SCHEMA)
    db.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('version', ?)", (str(VERSION),))
    scan = Scan(db, budget)
    claude = [os.path.join(r, "projects") for r in homes(home, ".claude", "CLAUDE_CONFIG_DIR")]
    codex = [os.path.join(r, sub) for r in homes(home, ".codex", "CODEX_HOME") for sub in ("sessions", "archived_sessions")]
    agents = {}
    found = scan_logs(scan, "claude", claude, lambda n: n.endswith(".jsonl"), claude_line, since)
    agents["claude"] = {"status": "found" if found else "none", "files": found}
    found = scan_logs(scan, "codex", codex, lambda n: n.startswith("rollout-") and n.endswith(".jsonl"), codex_line, since)
    agents["codex"] = {"status": "found" if found else "none", "files": found}
    agents["opencode"] = scan_opencode(scan, os.environ.get("XDG_DATA_HOME") or os.path.join(home, ".local", "share"), cache + ".opencode")
    db.commit()
    rows = figures(db, since)
    db.commit()
    db.close()
    return {
        "version": VERSION, "ok": True, "host": socket.gethostname(), "since": start.strftime("%Y-%m-%d"),
        "complete": scan.pending == 0, "agents": agents, "rows": rows,
        "stats": {"filesRead": scan.files_read, "bytesRead": scan.bytes_read, "pending": scan.pending, "ms": round((time.monotonic() - began) * 1000)},
    }


if __name__ == "__main__":
    try:
        os.nice(19)
    except OSError:
        pass
    sys.stdout.write(json.dumps(main(sys.argv[1:]), separators=(",", ":")) + "\n")
