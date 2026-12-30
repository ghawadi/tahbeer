"""Authentication, sessions, signed URLs, password hashing and rate limiting."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, HTTPException, Request, Response, status

from .config import get_hmac_key, settings
from .db import audit, connect, db, now_iso, one, rows, scalar
from .utils import iso, now_utc, parse_iso

PUBLIC_COOKIE = "tahbeer_session"
STAFF_COOKIE = "tahbeer_staff_session"
VISITOR_COOKIE = "tahbeer_vid"
GOOGLE_STATE_COOKIE = "tahbeer_oauth_state"

# Argon2id with 64 MiB memory and 3 passes (memory-hard, one-way).
_hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4, hash_len=32, salt_len=16)


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if not password_hash or not password:
        return False
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, ValueError):
        return False


def validate_password_strength(password: str) -> None:
    if len(password or "") < 8:
        raise HTTPException(status_code=400, detail={"code": "weak_password", "message": "Password must be at least 8 characters."})
    if len(password) > 256:
        raise HTTPException(status_code=400, detail={"code": "weak_password", "message": "Password is too long."})


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def random_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def ip_hash(ip: str) -> str:
    return hmac.new(get_hmac_key(), (ip or "").encode(), hashlib.sha256).hexdigest()[:24]


def pseudo_user(user_id: str | None) -> str | None:
    if not user_id:
        return None
    return hmac.new(get_hmac_key(), f"user:{user_id}".encode(), hashlib.sha256).hexdigest()[:16]


def pseudo_visitor(visitor_id: str | None) -> str | None:
    if not visitor_id:
        return None
    return hmac.new(get_hmac_key(), f"visitor:{visitor_id}".encode(), hashlib.sha256).hexdigest()[:16]


def client_ip(request: Request) -> str:
    # Coolify's Traefik sets X-Forwarded-For; take the left-most hop.
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    cf = request.headers.get("cf-connecting-ip")
    if cf:
        return cf.strip()
    return request.client.host if request.client else "0.0.0.0"


def public_user_dict(user: dict) -> dict:
    return {
        "id": user["id"],
        "email": user["email"],
        "name": user["name"],
        "role": user["role"],
        "locale": user["locale"],
        "theme": user["theme"],
        "playback_speed": user.get("playback_speed") or 1.0,
        "phone": user.get("phone"),
        "notify_inapp": bool(user.get("notify_inapp")),
        "notify_email": bool(user.get("notify_email")),
        "notify_sms": bool(user.get("notify_sms")),
        "email_verified": bool(user.get("email_verified_at")),
        "created_at": user["created_at"],
        "is_staff": user["role"] in ("REVIEWER", "ADMIN"),
    }


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------
def create_session(
    conn,
    user_id: str,
    kind: str,
    request: Request | None = None,
    days: int | None = None,
) -> tuple[str, datetime]:
    token = random_token(32)
    now = now_utc()
    ttl = days if days is not None else (settings.staff_session_days if kind == "staff" else settings.public_session_days)
    expires = now + timedelta(days=ttl)
    ua = (request.headers.get("user-agent") if request else "") or ""
    ip = client_ip(request) if request else ""
    conn.execute(
        "INSERT INTO sessions(token_hash, user_id, kind, created_at, expires_at, last_seen_at, user_agent, ip_hash) VALUES (?,?,?,?,?,?,?,?)",
        (hash_token(token), user_id, kind, iso(now), iso(expires), iso(now), ua[:300], ip_hash(ip)),
    )
    return token, expires


def set_session_cookie(response: Response, token: str, kind: str, expires: datetime | None = None) -> None:
    name = STAFF_COOKIE if kind == "staff" else PUBLIC_COOKIE
    max_age = int((expires - now_utc()).total_seconds()) if expires else (settings.staff_session_days if kind == "staff" else settings.public_session_days) * 86400
    kwargs: dict[str, Any] = dict(
        key=name,
        value=token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=max(0, max_age),
        path="/",
    )
    if settings.cookie_domain:
        kwargs["domain"] = settings.cookie_domain
    response.set_cookie(**kwargs)


def clear_session_cookie(response: Response, kind: str) -> None:
    name = STAFF_COOKIE if kind == "staff" else PUBLIC_COOKIE
    kwargs: dict[str, Any] = dict(key=name, httponly=True, secure=settings.cookie_secure, samesite="lax", path="/")
    if settings.cookie_domain:
        kwargs["domain"] = settings.cookie_domain
    response.delete_cookie(**kwargs)


def resolve_session(token: str | None, kind: str) -> tuple[dict | None, dict | None]:
    """Validate token against live account state. Returns (user, session)."""
    if not token:
        return None, None
    conn = connect()
    try:
        th = hash_token(token)
        sess = one(conn, "SELECT * FROM sessions WHERE token_hash = ? AND kind = ?", (th, kind))
        if not sess or sess.get("revoked_at"):
            return None, None
        exp = parse_iso(sess["expires_at"])
        if not exp or exp <= now_utc():
            return None, None
        user = one(conn, "SELECT * FROM users WHERE id = ?", (sess["user_id"],))
        if not user:
            return None, None
        if kind == "staff" and user["role"] not in ("REVIEWER", "ADMIN"):
            return None, None
        return user, sess
    finally:
        conn.close()


def _maybe_renew(token: str, kind: str, sess: dict, response: Response | None) -> None:
    if response is None or not sess:
        return
    now = now_utc()
    exp = parse_iso(sess["expires_at"])
    if not exp:
        return
    # Transparent renewal once less than half the lifetime remains.
    created = parse_iso(sess["created_at"]) or now
    total = (exp - created).total_seconds()
    remaining = (exp - now).total_seconds()
    if total > 0 and remaining < total * 0.5:
        ttl_days = settings.staff_session_days if kind == "staff" else settings.public_session_days
        new_exp = now + timedelta(days=ttl_days)
        try:
            with db(write=True) as conn:
                conn.execute(
                    "UPDATE sessions SET expires_at = ?, renewed_at = ?, last_seen_at = ? WHERE token_hash = ?",
                    (iso(new_exp), iso(now), iso(now), hash_token(token)),
                )
            set_session_cookie(response, token, kind, new_exp)
        except Exception:
            pass
    else:
        try:
            conn = connect()
            conn.execute("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?", (iso(now), hash_token(token)))
            conn.close()
        except Exception:
            pass


def get_optional_public_user(request: Request, response: Response | None = None) -> dict | None:
    token = request.cookies.get(PUBLIC_COOKIE)
    if not token:
        return None
    user, sess = resolve_session(token, "public")
    if user:
        _maybe_renew(token, "public", sess, response)
    return user


def require_public_user(request: Request, response: Response) -> dict:
    user = get_optional_public_user(request, response)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={"code": "auth_required", "message": "Sign in required."})
    return user


def get_optional_staff(request: Request, response: Response | None = None) -> dict | None:
    token = request.cookies.get(STAFF_COOKIE)
    if not token:
        return None
    user, sess = resolve_session(token, "staff")
    if user:
        _maybe_renew(token, "staff", sess, response)
    return user


def require_staff(request: Request, response: Response) -> dict:
    user = get_optional_staff(request, response)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail={"code": "staff_auth_required", "message": "Staff sign-in required."})
    if user["role"] not in ("REVIEWER", "ADMIN"):
        raise HTTPException(status_code=403, detail={"code": "forbidden", "message": "Staff access required."})
    return user


def require_admin(request: Request, response: Response) -> dict:
    user = require_staff(request, response)
    if user["role"] != "ADMIN":
        raise HTTPException(status_code=403, detail={"code": "admin_required", "message": "Administrator access required."})
    return user


def revoke_user_sessions(conn, user_id: str, kind: str | None = None, except_token_hash: str | None = None) -> None:
    now = now_iso()
    if kind:
        conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND kind = ? AND revoked_at IS NULL AND (? IS NULL OR token_hash != ?)",
            (now, user_id, kind, except_token_hash, except_token_hash),
        )
    else:
        conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND (? IS NULL OR token_hash != ?)",
            (now, user_id, except_token_hash, except_token_hash),
        )


def current_public_session_hash(request: Request) -> str | None:
    token = request.cookies.get(PUBLIC_COOKIE)
    return hash_token(token) if token else None


def current_staff_session_hash(request: Request) -> str | None:
    token = request.cookies.get(STAFF_COOKIE)
    return hash_token(token) if token else None


# ---------------------------------------------------------------------------
# Time-limited signed tokens (download links, etc.)
# ---------------------------------------------------------------------------
def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign_token(payload: dict, ttl_seconds: int) -> str:
    body = dict(payload)
    body["exp"] = int(time.time()) + int(ttl_seconds)
    body["n"] = secrets.token_hex(6)
    raw = json.dumps(body, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")
    sig = hmac.new(get_hmac_key(), raw, hashlib.sha256).digest()
    return f"{_b64e(raw)}.{_b64e(sig)}"


def verify_token(token: str, purpose: str | None = None) -> dict | None:
    try:
        raw_b64, sig_b64 = token.split(".", 1)
        raw = _b64d(raw_b64)
        sig = _b64d(sig_b64)
        expected = hmac.new(get_hmac_key(), raw, hashlib.sha256).digest()
        if not hmac.compare_digest(sig, expected):
            return None
        data = json.loads(raw.decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        if purpose and data.get("purpose") != purpose:
            return None
        return data
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Rate limiting (sliding window, per-process; single container deployment)
# ---------------------------------------------------------------------------
class RateLimiter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._last_prune = time.time()

    def check(self, key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        now = time.time()
        cutoff = now - window_seconds
        with self._lock:
            dq = self._hits[key]
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                retry = max(1, int(dq[0] + window_seconds - now))
                return False, retry
            dq.append(now)
            if now - self._last_prune > 300:
                self._prune(cutoff, now)
            return True, 0

    def _prune(self, cutoff: float, now: float) -> None:
        self._last_prune = now
        stale = [k for k, dq in self._hits.items() if not dq or dq[-1] <= cutoff]
        for k in stale:
            self._hits.pop(k, None)


limiter = RateLimiter()

# path prefix -> (limit, window seconds, bucket name)
ROUTE_LIMITS: list[tuple[str, int, int, str]] = [
    ("/api/auth/login", 25, 900, "login"),
    ("/api/staff/auth/login", 20, 900, "staff_login"),
    ("/api/auth/register", 10, 3600, "register"),
    ("/api/auth/forgot-password", 8, 3600, "reset"),
    ("/api/auth/reset-password", 10, 3600, "reset"),
    ("/api/auth/resend-verification", 6, 3600, "reset"),
    ("/api/auth/refresh", 120, 60, "refresh"),
    ("/api/uploads", 24, 3600, "upload"),
    ("/api/artwork", 40, 3600, "artwork"),
    ("/api/staff/direct-add", 120, 3600, "direct_add"),
    ("/api/staff/batch-add", 12, 3600, "batch_add"),
    ("/api/verify", 60, 3600, "verify"),
    ("/api/corrections", 30, 3600, "corrections"),
    ("/api/feedback", 30, 3600, "feedback"),
    ("/api/telemetry", 240, 60, "telemetry"),
    ("/api/analytics", 240, 60, "analytics"),
    ("/api/errors/report", 60, 60, "errors"),
    ("/api/downloads", 120, 3600, "downloads"),
]


def is_admin_staff_request(request: Request) -> bool:
    """Return True when the request carries a valid ADMIN staff session.
    Used for admin-only batch-add exceptions (no file-count or rate cap)."""
    token = request.cookies.get(STAFF_COOKIE)
    if not token:
        return False
    user, _sess = resolve_session(token, "staff")
    return bool(user and user.get("role") == "ADMIN")


def check_rate_limit(request: Request) -> tuple[bool, int]:
    path = request.url.path
    if not path.startswith("/api/"):
        return True, 0
    # Admin batch-add is intentionally not capped by file count or time/rate limits.
    if path == "/api/staff/batch-add" and request.method != "GET" and is_admin_staff_request(request):
        return True, 0
    ip = client_ip(request)
    ok, retry = limiter.check(f"global:{ip}", 1500, 60)
    if not ok:
        return False, retry
    for prefix, limit, window, name in ROUTE_LIMITS:
        if path.startswith(prefix):
            if request.method == "GET" and name in ("verify", "downloads", "upload"):
                continue
            ok, retry = limiter.check(f"{name}:{ip}", limit, window)
            if not ok:
                return False, retry
    return True, 0
