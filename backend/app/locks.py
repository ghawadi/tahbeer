"""Small in-process coordination helpers: keyed reentrant locks for serialising
work on the same track/upload, and semaphores that cap expensive FFmpeg and
Whisper concurrency so the worker pool cannot oversubscribe CPU or RAM."""
from __future__ import annotations

import threading
from contextlib import contextmanager

from .config import settings

_guard = threading.Lock()
_locks: dict[str, threading.RLock] = {}


@contextmanager
def resource_locks(*keys: str):
    """Acquire the requested resource locks in a stable order (reentrant per
    thread) and release them on exit."""
    ordered = sorted({k for k in keys if k})
    acquired: list[threading.RLock] = []
    with _guard:
        for key in ordered:
            lock = _locks.get(key)
            if lock is None:
                lock = threading.RLock()
                _locks[key] = lock
            acquired.append(lock)
    for lock in acquired:
        lock.acquire()
    try:
        yield
    finally:
        for lock in reversed(acquired):
            lock.release()


_ffmpeg_semaphore = threading.BoundedSemaphore(
    max(1, int(getattr(settings, "ffmpeg_concurrency", 4) or 4))
)
_whisper_semaphore = threading.BoundedSemaphore(
    max(1, int(getattr(settings, "whisper_workers", 1) or 1))
)


@contextmanager
def ffmpeg_slot():
    """Bound concurrent FFmpeg child processes across all worker threads."""
    _ffmpeg_semaphore.acquire()
    try:
        yield
    finally:
        _ffmpeg_semaphore.release()


@contextmanager
def whisper_slot():
    """Bound concurrent faster-whisper transcribe calls."""
    _whisper_semaphore.acquire()
    try:
        yield
    finally:
        _whisper_semaphore.release()
