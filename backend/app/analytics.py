"""First-party, PII-free analytics and error tracking with configurable retention.

Only allow-listed event names and bounded metadata keys are stored. Search text
is never persisted. Error messages/stacks/routes are scrubbed of emails, phone
numbers, token-like strings and query strings before storage.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
from datetime import timedelta
from typing import Any

from .db import audit, connect, db, get_setting, j, now_iso, one, rows
from .utils import iso, now_utc

log = logging.getLogger("tahbeer.analytics")

ALLOWED_EVENTS = {
    "page_view", "search", "filter", "play", "listen_complete", "download", "favorite", "playlist_add",
    "share", "verify", "upload_submit", "feedback_submit", "correction_submit", "map_open", "mushaf_open",
    "hadith_open", "timeline_open", "recommendation_click", "lyrics_open", "sign_in", "sign_up",
}
ALLOWED_META_KEYS = {"view", "surface", "mode", "count", "position", "result", "source", "riwaya", "page"}
ALLOWED_SURFACES = {"public", "staff", "system"}
MAX_META_LEN = 200


def _clean_path(path: Any) -> str:
    p = str(path or "").split("?", 1)[0].split("#", 1)[0]
    p = re.sub(r"[^\w\u0600-\u06FF/\-.:]", "", p)
    return p[:180]


def _clean_meta(meta: Any) -> dict:
    if not isinstance(meta, dict):
        return {}
    out: dict[str, Any] = {}
    for key, val in meta.items():
        k = str(key)
        if k not in ALLOWED_META_KEYS:
            continue
        if isinstance(val, bool):
            out[k] = val
        elif isinstance(val, (int, float)):
            try:
                out[k] = max(-1_000_000, min(1_000_000, round(float(val), 3)))
            except (ValueError, TypeError):
                continue
        elif isinstance(val, str):
            out[k] = val[:80]
        if len(out) >= 10:
            break
    return out


def record_event(
    conn,
    name: str,
    *,
    surface: str = "public",
    path: str = "",
    user_pseudo: str | None = None,
    visitor_pseudo: str | None = None,
    track_id: str | None = None,
    meta: dict | None = None,
) -> None:
    if name not in ALLOWED_EVENTS:
        return
    try:
        conn.execute(
            "INSERT INTO analytics_events(name, surface, path, user_pseudo, visitor_pseudo, track_id, meta_json, created_at) VALUES (?,?,?,?,?,?,?,?)",
            (name, surface if surface in ALLOWED_SURFACES else "public", _clean_path(path), user_pseudo, visitor_pseudo, track_id, j(_clean_meta(meta)), now_iso()),
        )
    except Exception as exc:
        log.warning("analytics write skipped: %s", exc)


def record_event_best_effort(name: str, **kwargs: Any) -> None:
    try:
        with db(write=True) as conn:
            record_event(conn, name, **kwargs)
    except Exception as exc:
        log.warning("analytics event failed: %s", exc)


# ---------------------------------------------------------------------------
# Errors
# ---------------------------------------------------------------------------
def scrub_pii(text: Any, limit: int = 500) -> str:
    s = str(text or "")
    s = re.sub(r"[\w.+-]+@[\w-]+\.[\w.-]+", "[email]", s)
    s = re.sub(r"https?://[^\s]+", "[url]", s)
    s = re.sub(r"(?<!\d)(?:\+?\d[\s\-().]?){7,}\d(?!\d)", "[number]", s)
    s = re.sub(r"\b[A-Za-z0-9_\-]{24,}\b", "[token]", s)
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", s)
    return s[:limit]


def record_error(surface: str, error_type: str, message: str, route: str, stack: str | None = None) -> None:
    try:
        surf = surface if surface in ("public", "staff") else "public"
        etype = scrub_pii(error_type or "Error", 80)
        msg = scrub_pii(message or "Unknown error", 500)
        rt = _clean_path(route or "")
        st = scrub_pii(stack or "", 4000)
        normalized = re.sub(r"\d+", "#", msg.lower())
        fp = hashlib.sha256(f"{surf}|{etype}|{normalized}|{rt.split('/')[1] if '/' in rt else rt}".encode("utf-8")).hexdigest()[:32]
        now = now_iso()
        with db(write=True) as conn:
            existing = one(conn, "SELECT id FROM error_groups WHERE fingerprint = ?", (fp,))
            if existing:
                conn.execute(
                    "UPDATE error_groups SET count = count + 1, last_seen = ?, message = ?, stack = ?, route = ?, resolved_at = NULL, resolved_by = NULL WHERE id = ?",
                    (now, msg, st, rt, existing["id"]),
                )
            else:
                conn.execute(
                    "INSERT INTO error_groups(fingerprint, surface, error_type, message, route, stack, count, first_seen, last_seen) VALUES (?,?,?,?,?,?,?,?,?)",
                    (fp, surf, etype, msg, rt, st, 1, now, now),
                )
    except Exception as exc:  # pragma: no cover - never propagate
        log.warning("error tracking failed: %s", exc)


# ---------------------------------------------------------------------------
# Analytics queries
# ---------------------------------------------------------------------------
def analytics_summary(days: int = 30) -> dict:
    days = days if days in (7, 30, 90) else 30
    since = iso(now_utc() - timedelta(days=days))
    conn = connect()
    try:
        total_events = one(conn, "SELECT COUNT(*) AS c FROM analytics_events WHERE created_at >= ?", (since,))["c"]
        unique_visitors = one(conn, "SELECT COUNT(DISTINCT visitor_pseudo) AS c FROM analytics_events WHERE created_at >= ? AND visitor_pseudo IS NOT NULL", (since,))["c"]
        unique_users = one(conn, "SELECT COUNT(DISTINCT user_pseudo) AS c FROM analytics_events WHERE created_at >= ? AND user_pseudo IS NOT NULL", (since,))["c"]
        breakdown = rows(conn, "SELECT name, COUNT(*) AS count FROM analytics_events WHERE created_at >= ? GROUP BY name ORDER BY count DESC", (since,))
        top_pages = rows(conn, "SELECT path, COUNT(*) AS count FROM analytics_events WHERE created_at >= ? AND name = 'page_view' GROUP BY path ORDER BY count DESC LIMIT 15", (since,))
        top_tracks = rows(
            conn,
            "SELECT t.id, t.title, t.play_count, t.duration_sec, COUNT(ae.id) AS events "
            "FROM analytics_events ae JOIN tracks t ON t.id = ae.track_id WHERE ae.created_at >= ? AND ae.track_id IS NOT NULL "
            "GROUP BY t.id ORDER BY events DESC LIMIT 10",
            (since,),
        )
        daily = rows(
            conn,
            "SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count FROM analytics_events WHERE created_at >= ? GROUP BY day ORDER BY day",
            (since,),
        )
        track_plays = one(conn, "SELECT COUNT(*) AS c FROM listening_events WHERE counted_play = 1 AND created_at >= ?", (since,))["c"]
        listening_seconds = one(conn, "SELECT COALESCE(SUM(delta_seconds), 0) AS s FROM listening_events WHERE created_at >= ?", (since,))["s"]
        signups = one(conn, "SELECT COUNT(*) AS c FROM users WHERE created_at >= ?", (since,))["c"]
        uploads = one(conn, "SELECT COUNT(*) AS c FROM upload_requests WHERE created_at >= ?", (since,))["c"]
        return {
            "window_days": days,
            "since": since,
            "totals": {
                "events": total_events,
                "unique_visitors": unique_visitors,
                "unique_users": unique_users,
                "counted_plays": track_plays,
                "listening_seconds": round(float(listening_seconds or 0), 1),
                "signups": signups,
                "uploads": uploads,
            },
            "events": breakdown,
            "top_pages": top_pages,
            "top_tracks": top_tracks,
            "daily": daily,
        }
    finally:
        conn.close()


def analytics_csv(days: int = 30) -> str:
    """Bounded CSV export of daily aggregates, events and top pages (no PII)."""
    import csv
    import io

    data = analytics_summary(days)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["section", "key", "value", "extra"])
    for k, v in data["totals"].items():
        w.writerow(["total", k, v, ""])
    for row in data["events"]:
        w.writerow(["event", row["name"], row["count"], ""])
    for row in data["top_pages"]:
        w.writerow(["page", row["path"], row["count"], ""])
    for row in data["daily"]:
        w.writerow(["daily", row["day"], row["count"], ""])
    for row in data["top_tracks"]:
        w.writerow(["track", row["title"], row["events"], row["id"]])
    return "\ufeff" + buf.getvalue()


# ---------------------------------------------------------------------------
# Retention
# ---------------------------------------------------------------------------
def run_retention_cleanup(conn=None) -> dict:
    own = conn is None
    if own:
        conn = connect()
        conn.execute("BEGIN IMMEDIATE")
    counts: dict[str, int] = {}
    try:
        now = now_utc()
        analytics_days = max(1, int(get_setting("analytics_retention_days", 90, conn) or 90))
        errors_days = max(1, int(get_setting("errors_retention_days", 90, conn) or 90))
        audit_days = max(1, int(get_setting("audit_retention_days", 730, conn) or 730))
        listening_days = max(1, int(get_setting("listening_retention_days", 365, conn) or 365))
        staging_days = max(1, int(get_setting("download_copy_days", 7, conn) or 7))
        c = conn.execute("DELETE FROM analytics_events WHERE created_at < ?", (iso(now - timedelta(days=analytics_days)),))
        counts["analytics_events"] = c.rowcount
        c = conn.execute("DELETE FROM error_groups WHERE last_seen < ?", (iso(now - timedelta(days=errors_days)),))
        counts["error_groups"] = c.rowcount
        c = conn.execute("DELETE FROM audit_log WHERE created_at < ?", (iso(now - timedelta(days=audit_days)),))
        counts["audit_log"] = c.rowcount
        c = conn.execute("DELETE FROM listening_events WHERE created_at < ?", (iso(now - timedelta(days=listening_days)),))
        counts["listening_events"] = c.rowcount
        c = conn.execute("DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)", (now_iso(), iso(now - timedelta(days=7))))
        counts["sessions"] = c.rowcount
        c = conn.execute("DELETE FROM auth_tokens WHERE expires_at < ? OR used_at IS NOT NULL", (now_iso(),))
        counts["auth_tokens"] = c.rowcount
        c = conn.execute("DELETE FROM worker_heartbeat WHERE last_seen < ?", (iso(now - timedelta(days=2)),))
        counts["heartbeats"] = c.rowcount
        c = conn.execute("DELETE FROM jobs WHERE status IN ('DONE','FAILED') AND updated_at < ?", (iso(now - timedelta(days=14)),))
        counts["jobs"] = c.rowcount
        old_copies = rows(conn, "SELECT id, path FROM download_copies WHERE created_at < ?", (iso(now - timedelta(days=staging_days)),))
        for cp in old_copies:
            if cp.get("path"):
                try:
                    __import__("pathlib").Path(cp["path"]).unlink(missing_ok=True)
                except OSError:
                    pass
        c = conn.execute("DELETE FROM download_copies WHERE created_at < ?", (iso(now - timedelta(days=staging_days)),))
        counts["download_copies"] = c.rowcount
        if own:
            conn.execute("COMMIT")
        return counts
    except Exception:
        if own:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
        raise
    finally:
        if own:
            conn.close()
