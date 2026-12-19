"""Durable SQLite job queue and in-process background worker.

Jobs survive restarts (RUNNING jobs are returned to QUEUED on startup), heavy
work runs sequentially off the request path, shutdown is graceful, and
scheduled maintenance covers trending, recommendations, retention and media
reconciliation."""
from __future__ import annotations

import json
import logging
import threading
import time
from datetime import timedelta

from .analytics import run_retention_cleanup
from .config import settings
from .db import connect, db, j, now_iso, one, pj, rows
from .discovery import compute_trending_scores, rebuild_recommendations
from .pipeline import (
    analyze_upload,
    build_download_copy_job,
    deliver_outbox_job,
    process_track,
    reconcile_media,
    refresh_auto_lyrics,
    refresh_default_artwork,
    refresh_upload_analysis,
    retag_all_tracks,
    run_generate_lyrics,
)
from .search import rebuild_search_index
from .utils import iso, now_utc

log = logging.getLogger("tahbeer.jobs")


def enqueue_job(conn, job_type: str, payload: dict | None = None, *, max_attempts: int = 1, dedupe: bool = False, delay_seconds: int = 0) -> int:
    payload_json = j(payload or {})
    if dedupe:
        existing = one(conn, "SELECT id FROM jobs WHERE type = ? AND payload_json = ? AND status IN ('QUEUED','RUNNING')", (job_type, payload_json))
        if existing:
            return int(existing["id"])
    now = now_iso()
    run_at = iso(now_utc() + timedelta(seconds=delay_seconds))
    cur = conn.execute(
        "INSERT INTO jobs(type, payload_json, status, attempts, max_attempts, run_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
        (job_type, payload_json, "QUEUED", 0, max(1, int(max_attempts)), run_at, now, now),
    )
    return int(cur.lastrowid)


def enqueue_job_best_effort(job_type: str, payload: dict | None = None, *, max_attempts: int = 1, dedupe: bool = False, delay_seconds: int = 0) -> int | None:
    try:
        with db(write=True) as conn:
            return enqueue_job(conn, job_type, payload, max_attempts=max_attempts, dedupe=dedupe, delay_seconds=delay_seconds)
    except Exception as exc:
        log.warning("could not enqueue %s: %s", job_type, exc)
        return None


def _handle_rebuild_recommendations(payload: dict) -> dict:
    return rebuild_recommendations(payload.get("trigger") or "scheduled")


def _handle_rebuild_trending(payload: dict) -> dict:
    return compute_trending_scores()


def _handle_rebuild_search(payload: dict) -> dict:
    return rebuild_search_index()


HANDLERS = {
    "analyze_upload": lambda p: analyze_upload(p["upload_id"]),
    "process_track": lambda p: process_track(p["track_id"]),
    "generate_lyrics": lambda p: run_generate_lyrics(p),
    "build_download": lambda p: build_download_copy_job(p["copy_id"]),
    "rebuild_recommendations": _handle_rebuild_recommendations,
    "rebuild_trending": _handle_rebuild_trending,
    "retention_cleanup": lambda p: run_retention_cleanup(),
    "reconcile_media": lambda p: reconcile_media(),
    "deliver_outbox": lambda p: deliver_outbox_job(),
    "rebuild_search": _handle_rebuild_search,
    "retag_all": lambda p: retag_all_tracks(p),
    "refresh_default_artwork": lambda p: refresh_default_artwork(p),
    "refresh_upload_analysis": lambda p: refresh_upload_analysis(p),
    "refresh_auto_lyrics": lambda p: refresh_auto_lyrics(p),
}


class Worker:
    def __init__(self) -> None:
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._current: int | None = None
        self._last_sched: dict[str, float] = {}

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        try:
            with db(write=True) as conn:
                # Crash recovery: interrupted jobs return to the queue.
                conn.execute("UPDATE jobs SET status = 'QUEUED', locked_at = NULL, updated_at = ? WHERE status = 'RUNNING'", (now_iso(),))
        except Exception as exc:
            log.warning("worker recovery failed: %s", exc)
        self._thread = threading.Thread(target=self._run, name="tahbeer-worker", daemon=True)
        self._thread.start()
        log.info("background worker started")

    def stop(self, timeout: float = 20.0) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=timeout)
            if self._thread.is_alive():
                log.warning("worker did not stop within %.0fs; active job will be recovered on next start", timeout)
        log.info("background worker stopped")

    def is_alive(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def heartbeat(self, detail: str = "") -> None:
        try:
            with db(write=True) as conn:
                conn.execute(
                    "INSERT INTO worker_heartbeat(name, last_seen, detail) VALUES ('worker', ?, ?) "
                    "ON CONFLICT(name) DO UPDATE SET last_seen = excluded.last_seen, detail = excluded.detail",
                    (now_iso(), detail[:200]),
                )
        except Exception:
            pass

    def _claim(self) -> dict | None:
        try:
            with db(write=True) as conn:
                now = now_iso()
                row = one(conn, "SELECT * FROM jobs WHERE status = 'QUEUED' AND run_at <= ? ORDER BY id LIMIT 1", (now,))
                if not row:
                    return None
                conn.execute(
                    "UPDATE jobs SET status = 'RUNNING', attempts = attempts + 1, locked_at = ?, updated_at = ? WHERE id = ? AND status = 'QUEUED'",
                    (now, now, row["id"]),
                )
                row["attempts"] = int(row["attempts"]) + 1
                return row
        except Exception as exc:
            log.warning("job claim failed: %s", exc)
            return None

    def _finish(self, job: dict, status: str, error: str | None = None) -> None:
        with db(write=True) as conn:
            conn.execute("UPDATE jobs SET status = ?, error = ?, locked_at = NULL, updated_at = ? WHERE id = ?", (status, error, now_iso(), job["id"]))

    def _run_job(self, job: dict) -> None:
        jtype = job["type"]
        handler = HANDLERS.get(jtype)
        payload = pj(job.get("payload_json"), {}) or {}
        if not handler:
            self._finish(job, "FAILED", f"unknown job type: {jtype}")
            return
        self._current = job["id"]
        self.heartbeat(f"{jtype} #{job['id']}")
        try:
            result = handler(payload)
            if isinstance(result, dict) and result.get("ok") is False:
                err = str(result.get("error") or "job reported failure")[:400]
                self._finish(job, "FAILED", err)
            else:
                self._finish(job, "DONE", None)
        except Exception as exc:
            log.exception("job %s #%s failed", jtype, job["id"])
            err = str(exc)[:400]
            if int(job.get("attempts") or 0) < int(job.get("max_attempts") or 1):
                with db(write=True) as conn:
                    conn.execute(
                        "UPDATE jobs SET status = 'QUEUED', error = ?, run_at = ?, locked_at = NULL, updated_at = ? WHERE id = ?",
                        (err, iso(now_utc() + timedelta(seconds=10)), now_iso(), job["id"]),
                    )
            else:
                self._finish(job, "FAILED", err)
        finally:
            self._current = None

    def _schedule_due(self) -> None:
        schedule = [
            ("deliver_outbox", 15, {"_max_attempts": 2}),
            ("rebuild_trending", max(60, settings.trending_rebuild_minutes * 60), {}),
            ("rebuild_recommendations", max(120, settings.recommendation_rebuild_minutes * 60), {"trigger": "scheduled"}),
            ("retention_cleanup", max(300, settings.retention_sweep_minutes * 60), {}),
            ("reconcile_media", 900, {}),
        ]
        now = time.time()
        for jtype, interval, extra in schedule:
            last = self._last_sched.get(jtype, 0.0)
            if now - last < interval:
                continue
            payload = {k: v for k, v in extra.items() if not k.startswith("_")}
            max_attempts = int(extra.get("_max_attempts", 1))
            if enqueue_job_best_effort(jtype, payload, max_attempts=max_attempts, dedupe=True) is not None:
                self._last_sched[jtype] = now

    def _run(self) -> None:
        self.heartbeat("starting")
        while not self._stop.is_set():
            try:
                self._schedule_due()
                job = self._claim()
                if job:
                    self._run_job(job)
                    self.heartbeat("idle")
                else:
                    self.heartbeat("idle")
                    self._stop.wait(0.8)
            except Exception as exc:  # pragma: no cover - keep worker alive
                log.exception("worker loop error: %s", exc)
                self._stop.wait(2.0)
        self.heartbeat("stopped")


_worker: Worker | None = None
_worker_lock = threading.Lock()


def start_worker() -> Worker:
    global _worker
    with _worker_lock:
        if _worker is None:
            _worker = Worker()
        _worker.start()
        return _worker


def stop_worker(timeout: float = 20.0) -> None:
    global _worker
    with _worker_lock:
        if _worker:
            _worker.stop(timeout=timeout)
            _worker = None


def worker_alive() -> bool:
    return bool(_worker and _worker.is_alive())
