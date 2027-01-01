"""SQLite access helpers. A fresh connection is opened per unit of work so
request threads and the background worker never share a connection."""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Iterator

from .config import settings
from .table_filters import normalize_filter_text
from .utils import new_id  # re-exported for convenience

_local = threading.local()
_init_lock = threading.Lock()
_initialised = False

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def connect() -> sqlite3.Connection:
    settings.db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(settings.db_path), timeout=40.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    # Arabic-aware text normalisation used by the staff table column filters.
    conn.create_function("norm_text", 1, normalize_filter_text, deterministic=True)
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.execute("PRAGMA synchronous = NORMAL")
    return conn


def _migrate_upload_requests(conn: sqlite3.Connection) -> None:
    """Make upload_requests accept guest submissions (nullable user_id plus
    hashed guest access token and optional contact email)."""
    cols = {r["name"]: {"notnull": int(r["notnull"] or 0)} for r in conn.execute("PRAGMA table_info(upload_requests)")}
    if not cols:
        return
    user_notnull = bool(cols.get("user_id", {}).get("notnull"))
    if "contact_email" in cols and "access_token_hash" in cols and not user_notnull:
        return
    fk = conn.execute("PRAGMA foreign_keys").fetchone()[0]
    conn.execute("PRAGMA foreign_keys = OFF")
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            """
            CREATE TABLE upload_requests_new (
                id TEXT PRIMARY KEY,
                user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
                contact_email TEXT,
                access_token_hash TEXT,
                title TEXT NOT NULL,
                genre_id TEXT REFERENCES genres(id) ON DELETE SET NULL,
                performer_ids_json TEXT NOT NULL DEFAULT '[]',
                place_id TEXT REFERENCES places(id) ON DELETE SET NULL,
                recording_year INTEGER,
                recording_month INTEGER,
                recording_day INTEGER,
                recording_precision TEXT NOT NULL DEFAULT '',
                lyricists_json TEXT NOT NULL DEFAULT '[]',
                hadith_book TEXT,
                artwork_path TEXT,
                artwork_mime TEXT,
                original_filename TEXT,
                file_path TEXT,
                file_size INTEGER NOT NULL DEFAULT 0,
                real_format TEXT,
                status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
                analysis_status TEXT NOT NULL DEFAULT 'QUEUED',
                analysis_json TEXT,
                suggestions_json TEXT,
                rejection_reason TEXT,
                track_id TEXT,
                submitted_notes TEXT,
                reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
                reviewed_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        targets = [
            "id", "user_id", "contact_email", "access_token_hash", "title", "genre_id", "performer_ids_json",
            "place_id", "recording_year", "recording_month", "recording_day", "recording_precision",
            "lyricists_json", "hadith_book", "artwork_path", "artwork_mime", "original_filename", "file_path",
            "file_size", "real_format", "status", "analysis_status", "analysis_json", "suggestions_json",
            "rejection_reason", "track_id", "submitted_notes", "reviewed_by", "reviewed_at", "created_at", "updated_at",
        ]
        exprs = [c if c in cols else "NULL" for c in targets]
        conn.execute(
            f"INSERT INTO upload_requests_new ({', '.join(targets)}) SELECT {', '.join(exprs)} FROM upload_requests"
        )
        conn.execute("DROP TABLE upload_requests")
        conn.execute("ALTER TABLE upload_requests_new RENAME TO upload_requests")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_uploads_status ON upload_requests(status, created_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_uploads_user ON upload_requests(user_id, created_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_uploads_token ON upload_requests(access_token_hash)")
        conn.execute("COMMIT")
    except Exception:
        try:
            conn.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        raise
    finally:
        conn.execute(f"PRAGMA foreign_keys = {'ON' if fk else 'OFF'}")


def init_db(force: bool = False) -> None:
    global _initialised
    with _init_lock:
        if _initialised and not force:
            return
        conn = connect()
        try:
            conn.execute("PRAGMA journal_mode = WAL")
            _migrate_upload_requests(conn)
            conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        finally:
            conn.close()
        _initialised = True


@contextmanager
def db(write: bool = False) -> Iterator[sqlite3.Connection]:
    """Context manager with explicit transaction control.

    ``write=True`` wraps the block in BEGIN IMMEDIATE ... COMMIT (and
    rollback on error), avoiding SQLite's upgrade deadlocks for concurrent
    writers. Reads run without a transaction wrapper.
    """
    conn = connect()
    try:
        if write:
            conn.execute("BEGIN IMMEDIATE")
        yield conn
        if write:
            conn.execute("COMMIT")
    except Exception:
        if write:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
        raise
    finally:
        conn.close()


def rows(conn: sqlite3.Connection, sql: str, params: Iterable[Any] = ()) -> list[dict]:
    cur = conn.execute(sql, tuple(params))
    return [dict(r) for r in cur.fetchall()]


def one(conn: sqlite3.Connection, sql: str, params: Iterable[Any] = ()) -> dict | None:
    cur = conn.execute(sql, tuple(params))
    r = cur.fetchone()
    return dict(r) if r else None


def scalar(conn: sqlite3.Connection, sql: str, params: Iterable[Any] = (), default: Any = None) -> Any:
    cur = conn.execute(sql, tuple(params))
    r = cur.fetchone()
    return r[0] if r and r[0] is not None else default


def q(sql: str, params: Iterable[Any] = ()) -> list[dict]:
    conn = connect()
    try:
        return rows(conn, sql, params)
    finally:
        conn.close()


def qone(sql: str, params: Iterable[Any] = ()) -> dict | None:
    conn = connect()
    try:
        return one(conn, sql, params)
    finally:
        conn.close()


def j(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def pj(value: Any, default: Any = None) -> Any:
    if value is None or value == "":
        return default
    if isinstance(value, (list, dict)):
        return value
    try:
        return json.loads(value)
    except (ValueError, TypeError):
        return default


def get_setting(key: str, default: Any = None, conn: sqlite3.Connection | None = None) -> Any:
    if conn is not None:
        r = one(conn, "SELECT value FROM system_settings WHERE key = ?", (key,))
        return pj(r["value"], default) if r else default
    r = qone("SELECT value FROM system_settings WHERE key = ?", (key,))
    return pj(r["value"], default) if r else default


def set_setting(key: str, value: Any, conn: sqlite3.Connection | None = None) -> None:
    raw = json.dumps(value, ensure_ascii=False)
    if conn is not None:
        conn.execute(
            "INSERT INTO system_settings(key, value, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            (key, raw, now_iso()),
        )
        return
    with db(write=True) as c:
        c.execute(
            "INSERT INTO system_settings(key, value, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            (key, raw, now_iso()),
        )


def audit(
    action: str,
    actor: dict | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    summary: str = "",
    before: Any = None,
    after: Any = None,
    conn: sqlite3.Connection | None = None,
) -> None:
    """Best-effort staff audit trail. Never allowed to break a primary action."""
    import logging

    log = logging.getLogger("tahbeer.audit")
    secret_keys = {"password", "password_hash", "token", "access_token", "secret", "authorization", "cookie", "evidence", "file", "data", "base64"}
    raw_secret_keys = secret_keys | {"api_key", "signing_key"}

    def scrub(value: Any, depth: int = 0) -> Any:
        if depth > 3:
            return "…"
        if isinstance(value, dict):
            out = {}
            for k, v in value.items():
                if any(s in str(k).lower() for s in raw_secret_keys):
                    out[k] = "[redacted]"
                else:
                    out[k] = scrub(v, depth + 1)
            return out
        if isinstance(value, list):
            return [scrub(v, depth + 1) for v in value[:30]]
        if isinstance(value, str):
            return value[:500] + ("…" if len(value) > 500 else "")
        return value

    def _write(c: sqlite3.Connection) -> None:
        try:
            c.execute(
                "INSERT INTO audit_log(actor_id, actor_label, actor_role, action, entity_type, entity_id, summary, before_json, after_json, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    actor.get("id") if actor else None,
                    (actor.get("email") or actor.get("name") or "system")[:200] if actor else "system",
                    (actor.get("role") or "SYSTEM") if actor else "SYSTEM",
                    action[:120],
                    (entity_type or "")[:80],
                    str(entity_id)[:120] if entity_id is not None else None,
                    (summary or "")[:500],
                    json.dumps(scrub(before), ensure_ascii=False)[:6000] if before is not None else None,
                    json.dumps(scrub(after), ensure_ascii=False)[:6000] if after is not None else None,
                    now_iso(),
                ),
            )
        except Exception as exc:  # pragma: no cover - defensive
            log.warning("audit write failed: %s", exc)

    try:
        if conn is not None:
            _write(conn)
        else:
            with db(write=True) as c:
                _write(c)
    except Exception as exc:  # pragma: no cover
        log.warning("audit unavailable: %s", exc)


def bump_session_version(conn: sqlite3.Connection, user_id: str) -> None:
    conn.execute("UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE id = ?", (now_iso(), user_id))
