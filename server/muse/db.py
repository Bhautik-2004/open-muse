"""Small SQLite layer. Rows are plain dicts; JSON columns are encoded and decoded here."""

import json
import sqlite3
import threading
import time
import uuid

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires REAL);
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY, kind TEXT, name TEXT, base_url TEXT, api_key TEXT, created REAL);
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY, name TEXT, slug TEXT UNIQUE, role TEXT, instructions TEXT, color TEXT,
  engine TEXT, provider_id TEXT, model TEXT, autonomy TEXT, vision INTEGER DEFAULT 1, created REAL);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, kind TEXT, title TEXT, bot_ids TEXT, created REAL, updated REAL, read_at REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT, bot_id TEXT, parts TEXT, status TEXT,
  usage TEXT, created REAL);
CREATE INDEX IF NOT EXISTS messages_conv ON messages (conversation_id, created);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, kind TEXT, conversation_id TEXT, message_id TEXT, bot_id TEXT, tool TEXT,
  title TEXT, detail TEXT, reason TEXT, rule_key TEXT, status TEXT, note TEXT, created REAL, resolved REAL);
CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY, bot_id TEXT, tool TEXT, rule_key TEXT, title TEXT, created REAL);
CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY, bot_id TEXT, conversation_id TEXT, title TEXT, prompt TEXT, cron TEXT, tz TEXT,
  run_at REAL, hook_token TEXT, enabled INTEGER, next_run REAL, last_run REAL, created REAL);
CREATE TABLE IF NOT EXISTS memories (id TEXT PRIMARY KEY, bot_id TEXT, content TEXT, created REAL);
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY, bot_id TEXT, title TEXT, note TEXT, steps TEXT, status TEXT, created REAL, updated REAL);
CREATE TABLE IF NOT EXISTS ideas (
  id TEXT PRIMARY KEY, bot_id TEXT, conversation_id TEXT, title TEXT, why TEXT, status TEXT, created REAL);
CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY, name TEXT UNIQUE, description TEXT, body TEXT, created REAL);
CREATE TABLE IF NOT EXISTS connectors (
  id TEXT PRIMARY KEY, name TEXT UNIQUE, kind TEXT, config TEXT, enabled INTEGER, created REAL);
CREATE TABLE IF NOT EXISTS cli_sessions (
  bot_id TEXT, conversation_id TEXT, engine TEXT, session_id TEXT, seen REAL,
  PRIMARY KEY (bot_id, conversation_id, engine));
"""

# Columns added after 0.1.0, for databases made before them.
ADDED = {
    "bots": {
        "shape": "TEXT DEFAULT ''", "checkins": "TEXT DEFAULT 'off'", "next_checkin": "REAL",
        "last_checkin": "REAL", "checkin_note": "TEXT DEFAULT ''",
    },
    "messages": {"reactions": "TEXT"},
    "conversations": {"main": "INTEGER DEFAULT 0", "recap": "TEXT DEFAULT ''", "recap_until": "REAL DEFAULT 0"},
}  # fmt: skip

JSON_COLUMNS = {"parts", "bot_ids", "detail", "usage", "steps", "reactions"}
BOOL_COLUMNS = {"enabled", "vision", "main"}
TABLES = {
    "providers", "bots", "conversations", "messages", "approvals", "rules",
    "routines", "memories", "skills", "connectors", "goals", "ideas",
}  # fmt: skip

_conn: sqlite3.Connection | None = None
_lock = threading.RLock()


def connect(path=None) -> None:
    global _conn
    if path is None:
        config.DATA_DIR.mkdir(parents=True, exist_ok=True)
        config.IMAGE_DIR.mkdir(parents=True, exist_ok=True)
        path = config.DATA_DIR / "muse.db"
    _conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
    _conn.row_factory = sqlite3.Row
    _conn.execute("PRAGMA journal_mode=WAL")
    _conn.executescript(SCHEMA)
    _migrate()


def _migrate() -> None:
    for table, columns in ADDED.items():
        have = {r["name"] for r in _conn.execute(f"PRAGMA table_info({table})")}
        for name, kind in columns.items():
            if name in have:
                continue
            _conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")
            if (table, name) == ("conversations", "main"):
                # The chat each bot was last used in carries on as its main one.
                _conn.execute(
                    "UPDATE conversations SET main = 1 WHERE id IN (SELECT id FROM (SELECT id, row_number() OVER "
                    "(PARTITION BY bot_ids ORDER BY updated DESC) AS n FROM conversations WHERE kind = 'dm') "
                    "WHERE n = 1)"
                )


def _decode(row: sqlite3.Row) -> dict:
    out = dict(row)
    for key in JSON_COLUMNS & out.keys():
        out[key] = json.loads(out[key]) if out[key] else None
    for key in BOOL_COLUMNS & out.keys():
        out[key] = bool(out[key])
    return out


def _encode(values: dict) -> dict:
    return {k: json.dumps(v) if k in JSON_COLUMNS else v for k, v in values.items()}


def execute(sql: str, *args) -> int:
    with _lock:
        return _conn.execute(sql, args).rowcount


def query(sql: str, *args) -> list[dict]:
    with _lock:
        return [_decode(r) for r in _conn.execute(sql, args).fetchall()]


def one(sql: str, *args) -> dict | None:
    rows = query(sql, *args)
    return rows[0] if rows else None


def get(table: str, id: str) -> dict | None:
    assert table in TABLES
    return one(f"SELECT * FROM {table} WHERE id = ?", id)


def insert(table: str, **values) -> dict:
    assert table in TABLES
    values.setdefault("id", uuid.uuid4().hex[:16])
    values.setdefault("created", time.time())
    row = _encode(values)
    cols = ", ".join(row)
    marks = ", ".join("?" * len(row))
    execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", *row.values())
    return get(table, values["id"])


def update(table: str, id: str, **values) -> dict | None:
    assert table in TABLES
    if values:
        row = _encode(values)
        sets = ", ".join(f"{k} = ?" for k in row)
        execute(f"UPDATE {table} SET {sets} WHERE id = ?", *row.values(), id)
    return get(table, id)


def delete(table: str, id: str) -> bool:
    assert table in TABLES
    return execute(f"DELETE FROM {table} WHERE id = ?", id) > 0


def setting(key: str, default=None):
    row = one("SELECT value FROM settings WHERE key = ?", key)
    return json.loads(row["value"]) if row else default


def set_setting(key: str, value) -> None:
    execute(
        "INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        key,
        json.dumps(value),
    )
