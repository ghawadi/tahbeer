"""Public authentication, account settings, Google OAuth and self-deletion."""
from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
from datetime import timedelta
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from ..analytics import record_event
from ..config import get_hmac_key, settings
from ..db import audit, db, now_iso, one, rows
from ..notifications import send_auth_email
from ..security import (
    GOOGLE_STATE_COOKIE,
    PUBLIC_COOKIE,
    STAFF_COOKIE,
    clear_session_cookie,
    create_session,
    current_public_session_hash,
    get_optional_public_user,
    hash_password,
    hash_token,
    ip_hash,
    client_ip,
    pseudo_user,
    public_user_dict,
    random_token,
    require_public_user,
    revoke_user_sessions,
    set_session_cookie,
    validate_password_strength,
    verify_password,
)
from ..utils import clean_str, iso, is_valid_email, new_id, now_utc, parse_iso

log = logging.getLogger("tahbeer.auth")
router = APIRouter(prefix="/api", tags=["auth"])

_DUMMY_HASH = "$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHRzYWx0c2FsdA$3gk8Qd1Xk3J2mB1G9O2v9m1Q7q2bq3x0m1n6x7Qh6x8"


def _dev_link(path: str) -> str | None:
    if settings.dev_links_enabled():
        return f"{settings.app_origin}{path}"
    return None


def _create_auth_token(conn, user_id: str, purpose: str, ttl_minutes: int) -> str:
    raw = random_token(32)
    conn.execute("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL", (user_id, purpose))
    conn.execute(
        "INSERT INTO auth_tokens(id, user_id, purpose, token_hash, expires_at, created_at) VALUES (?,?,?,?,?,?)",
        (new_id(12), user_id, purpose, hash_token(raw), iso(now_utc() + timedelta(minutes=ttl_minutes)), now_iso()),
    )
    return raw


def _send_verification(user: dict, token: str) -> dict:
    link = f"{settings.app_origin}/{user.get('locale') or 'ar'}/verify-email?token={token}"
    subject = "تأكيد بريدك في تحبير / Verify your Tahbeer email"
    body = (
        f"مرحباً {user.get('name') or ''},\n\n"
        f"لتأكيد بريدك الإلكتروني في تحبير افتح الرابط التالي خلال 24 ساعة:\n{link}\n\n"
        f"Confirm your Tahbeer email within 24 hours:\n{link}\n\n"
        "إن لم تكن أنت من أنشأ هذا الحساب فتجاهل هذه الرسالة."
    )
    mode = send_auth_email(user["email"], subject, body)
    return {"sent": True, "mode": mode, "dev_link": link if _dev_link("") else None}


def _send_reset(user: dict, token: str) -> dict:
    link = f"{settings.app_origin}/{user.get('locale') or 'ar'}/reset-password?token={token}"
    subject = "إعادة تعيين كلمة المرور في تحبير / Reset your Tahbeer password"
    body = (
        f"مرحباً {user.get('name') or ''},\n\n"
        f"لإعادة تعيين كلمة المرور افتح الرابط التالي خلال 30 دقيقة:\n{link}\n\n"
        f"Reset your password within 30 minutes:\n{link}\n\n"
        "إن لم تطلب ذلك فتجاهل هذه الرسالة؛ كلمة مرورك الحالية آمنة."
    )
    mode = send_auth_email(user["email"], subject, body)
    return {"sent": True, "mode": mode, "dev_link": link if _dev_link("") else None}


class RegisterIn(BaseModel):
    email: str
    password: str
    name: str = ""
    locale: str = "ar"


class LoginIn(BaseModel):
    email: str
    password: str


class TokenIn(BaseModel):
    token: str


class ForgotIn(BaseModel):
    email: str


class ResetIn(BaseModel):
    token: str
    password: str


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str


class MePatchIn(BaseModel):
    name: str | None = None
    locale: str | None = None
    theme: str | None = None
    playback_speed: float | None = None
    phone: str | None = None
    notify_inapp: bool | None = None
    notify_email: bool | None = None
    notify_sms: bool | None = None


class DeleteMeIn(BaseModel):
    password: str | None = None


@router.post("/auth/register")
def register(payload: RegisterIn, request: Request, response: Response):
    email = (payload.email or "").strip().lower()
    name = clean_str(payload.name, 80)
    locale = payload.locale if payload.locale in ("ar", "en") else "ar"
    if not is_valid_email(email):
        raise HTTPException(400, {"code": "invalid_email", "message": "Invalid email address."})
    validate_password_strength(payload.password)
    if not name:
        name = email.split("@")[0][:80]
    now = now_iso()
    with db(write=True) as conn:
        if one(conn, "SELECT id FROM users WHERE email = ?", (email,)):
            raise HTTPException(409, {"code": "email_taken", "message": "An account with this email already exists."})
        uid = new_id(12)
        conn.execute(
            "INSERT INTO users(id, email, password_hash, name, role, locale, theme, notify_inapp, notify_email, notify_sms, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (uid, email, hash_password(payload.password), name, "REGISTERED", locale, "system", 1, 1, 0, now, now),
        )
        token = _create_auth_token(conn, uid, "verify_email", 24 * 60)
        user = one(conn, "SELECT * FROM users WHERE id = ?", (uid,))
        sess_token, expires = create_session(conn, uid, "public", request)
        audit("user.register", user, "user", uid, f"New listener account registered ({locale})", conn=conn)
        record_event(conn, "sign_up", surface="public", path=f"/{locale}/register", user_pseudo=pseudo_user(uid), visitor_pseudo=None, meta={"locale": locale})
    set_session_cookie(response, sess_token, "public", expires)
    verification = _send_verification(user, token)
    return {"user": public_user_dict(user), "verification": verification}


@router.post("/auth/login")
def login(payload: LoginIn, request: Request, response: Response):
    email = (payload.email or "").strip().lower()
    with db() as conn:
        user = one(conn, "SELECT * FROM users WHERE email = ?", (email,))
    if not user or not user.get("password_hash"):
        try:
            verify_password(payload.password or "x", _DUMMY_HASH)
        except Exception:
            pass
        raise HTTPException(401, {"code": "invalid_credentials", "message": "Incorrect email or password."})
    if not verify_password(payload.password or "", user["password_hash"]):
        raise HTTPException(401, {"code": "invalid_credentials", "message": "Incorrect email or password."})
    with db(write=True) as conn:
        token, expires = create_session(conn, user["id"], "public", request)
        record_event(conn, "sign_in", surface="public", path="/login", user_pseudo=pseudo_user(user["id"]), meta={"role": user["role"]})
    set_session_cookie(response, token, "public", expires)
    return {"user": public_user_dict(user)}


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(PUBLIC_COOKIE)
    if token:
        with db(write=True) as conn:
            conn.execute("UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND kind = 'public' AND revoked_at IS NULL", (now_iso(), hash_token(token)))
    clear_session_cookie(response, "public")
    return {"ok": True}


@router.get("/auth/me")
def me(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    return {"user": public_user_dict(user) if user else None}


@router.post("/auth/refresh")
def refresh_session(request: Request, response: Response, user: dict = Depends(require_public_user)):
    return {"user": public_user_dict(user)}


@router.post("/auth/verify-email")
def verify_email(payload: TokenIn):
    raw = (payload.token or "").strip()
    if not raw:
        raise HTTPException(400, {"code": "invalid_token", "message": "Invalid verification link."})
    now = now_iso()
    with db(write=True) as conn:
        tok = one(conn, "SELECT * FROM auth_tokens WHERE token_hash = ? AND purpose = 'verify_email'", (hash_token(raw),))
        if not tok or tok.get("used_at") or not parse_iso(tok["expires_at"]) or parse_iso(tok["expires_at"]) <= now_utc():
            raise HTTPException(400, {"code": "invalid_token", "message": "This verification link is invalid or expired."})
        conn.execute("UPDATE auth_tokens SET used_at = ? WHERE id = ?", (now, tok["id"]))
        conn.execute("UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?", (now, now, tok["user_id"]))
        user = one(conn, "SELECT * FROM users WHERE id = ?", (tok["user_id"],))
        audit("user.email_verified", user, "user", tok["user_id"], "Email verified", conn=conn)
    return {"ok": True, "user": public_user_dict(user) if user else None}


@router.post("/auth/resend-verification")
def resend_verification(request: Request, response: Response, user: dict = Depends(require_public_user)):
    if user.get("email_verified_at"):
        return {"ok": True, "already_verified": True}
    with db(write=True) as conn:
        token = _create_auth_token(conn, user["id"], "verify_email", 24 * 60)
    return {"ok": True, "verification": _send_verification(user, token)}


@router.post("/auth/forgot-password")
def forgot_password(payload: ForgotIn):
    email = (payload.email or "").strip().lower()
    generic = {"ok": True, "message": "If an account exists for this email, a reset link has been sent."}
    if not is_valid_email(email):
        return generic
    reset_info = None
    with db(write=True) as conn:
        user = one(conn, "SELECT * FROM users WHERE email = ?", (email,))
        if user:
            token = _create_auth_token(conn, user["id"], "reset_password", 30)
            reset_info = (dict(user), token)
            audit("user.password_reset_requested", None, "user", user["id"], "Password reset requested", conn=conn)
    if reset_info:
        info = _send_reset(reset_info[0], reset_info[1])
        if info.get("dev_link"):
            generic["dev_link"] = info["dev_link"]
        generic["delivery"] = info["mode"]
    return generic


@router.post("/auth/reset-password")
def reset_password(payload: ResetIn, response: Response):
    validate_password_strength(payload.password)
    raw = (payload.token or "").strip()
    now = now_iso()
    with db(write=True) as conn:
        tok = one(conn, "SELECT * FROM auth_tokens WHERE token_hash = ? AND purpose = 'reset_password'", (hash_token(raw),))
        if not tok or tok.get("used_at") or not parse_iso(tok["expires_at"]) or parse_iso(tok["expires_at"]) <= now_utc():
            raise HTTPException(400, {"code": "invalid_token", "message": "This reset link is invalid or expired."})
        conn.execute("UPDATE auth_tokens SET used_at = ? WHERE id = ?", (now, tok["id"]))
        conn.execute("UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = 'reset_password' AND used_at IS NULL", (now, tok["user_id"]))
        conn.execute("UPDATE users SET password_hash = ?, session_version = session_version + 1, updated_at = ? WHERE id = ?", (hash_password(payload.password), now, tok["user_id"]))
        revoke_user_sessions(conn, tok["user_id"])
        user = one(conn, "SELECT * FROM users WHERE id = ?", (tok["user_id"],))
        audit("user.password_reset", user, "user", tok["user_id"], "Password reset completed; all sessions revoked", conn=conn)
    clear_session_cookie(response, "public")
    clear_session_cookie(response, "staff")
    return {"ok": True}


@router.post("/auth/change-password")
def change_password(payload: ChangePasswordIn, request: Request, response: Response, user: dict = Depends(require_public_user)):
    if user.get("password_hash"):
        if not verify_password(payload.current_password or "", user["password_hash"]):
            raise HTTPException(400, {"code": "wrong_password", "message": "Current password is incorrect."})
    elif not user.get("email_verified_at"):
        raise HTTPException(400, {"code": "wrong_password", "message": "Verify your email before setting a password."})
    validate_password_strength(payload.new_password)
    current_hash = current_public_session_hash(request)
    with db(write=True) as conn:
        conn.execute("UPDATE users SET password_hash = ?, session_version = session_version + 1, updated_at = ? WHERE id = ?", (hash_password(payload.new_password), now_iso(), user["id"]))
        revoke_user_sessions(conn, user["id"], None, except_token_hash=current_hash)
        audit("user.password_changed", user, "user", user["id"], "Password changed; all other sessions revoked", conn=conn)
    return {"ok": True, "sessions_revoked": True}


@router.patch("/me")
def patch_me(payload: MePatchIn, user: dict = Depends(require_public_user)):
    updates: dict = {}
    if payload.name is not None:
        name = clean_str(payload.name, 80)
        if not name:
            raise HTTPException(400, {"code": "invalid_name", "message": "Name is required."})
        updates["name"] = name
    if payload.locale is not None:
        if payload.locale not in ("ar", "en"):
            raise HTTPException(400, {"code": "invalid_locale", "message": "Unsupported locale."})
        updates["locale"] = payload.locale
    if payload.theme is not None:
        if payload.theme not in ("light", "dark", "system"):
            raise HTTPException(400, {"code": "invalid_theme", "message": "Unsupported theme."})
        updates["theme"] = payload.theme
    if payload.playback_speed is not None:
        try:
            speed = float(payload.playback_speed)
        except (TypeError, ValueError):
            raise HTTPException(400, {"code": "invalid_speed", "message": "Invalid playback speed."})
        speed = max(0.5, min(2.0, round(speed * 100) / 100))
        updates["playback_speed"] = speed
    if payload.phone is not None:
        phone = clean_str(payload.phone, 30)
        if phone and not __import__("re").match(r"^\+?[0-9\s\-()]{7,24}$", phone):
            raise HTTPException(400, {"code": "invalid_phone", "message": "Invalid phone number."})
        updates["phone"] = phone or None
    for key in ("notify_inapp", "notify_email", "notify_sms"):
        val = getattr(payload, key)
        if val is not None:
            updates[key] = 1 if val else 0
    if updates:
        sets = ", ".join(f"{k} = ?" for k in updates)
        with db(write=True) as conn:
            conn.execute(f"UPDATE users SET {sets}, updated_at = ? WHERE id = ?", list(updates.values()) + [now_iso(), user["id"]])
    with db() as conn:
        fresh = one(conn, "SELECT * FROM users WHERE id = ?", (user["id"],))
    return {"user": public_user_dict(fresh)}


@router.post("/me/delete")
def delete_me(payload: DeleteMeIn, request: Request, response: Response, user: dict = Depends(require_public_user)):
    if user["role"] in ("REVIEWER", "ADMIN"):
        raise HTTPException(403, {"code": "staff_self_delete_forbidden", "message": "Staff accounts cannot delete themselves."})
    if user.get("password_hash"):
        if not verify_password(payload.password or "", user["password_hash"]):
            raise HTTPException(400, {"code": "wrong_password", "message": "Password confirmation is incorrect."})
    copy_paths: list[str] = []
    with db(write=True) as conn:
        owns_uploads = one(conn, "SELECT 1 AS x FROM upload_requests WHERE user_id = ? LIMIT 1", (user["id"],))
        owns_corrections = one(conn, "SELECT 1 AS x FROM corrections WHERE user_id = ? LIMIT 1", (user["id"],))
        if owns_uploads or owns_corrections:
            raise HTTPException(409, {"code": "has_dependencies", "message": "Accounts with upload or correction records cannot be deleted. Contact staff."})
        copy_paths = [r["path"] for r in rows(conn, "SELECT path FROM download_copies WHERE user_id = ? AND path IS NOT NULL", (user["id"],))]
        # Pseudonymous retention: analytics user_pseudo stays a non-reversible HMAC;
        # listening history keeps visitor_pseudo with user_id set NULL by the FK.
        audit("user.self_deleted", user, "user", user["id"], "Listener deleted own account; listening/analytics history anonymised", conn=conn)
        conn.execute("DELETE FROM users WHERE id = ?", (user["id"],))
    for p in copy_paths:
        try:
            __import__("pathlib").Path(p).unlink(missing_ok=True)
        except OSError:
            pass
    clear_session_cookie(response, "public")
    return {"deleted": True, "anonymized_history": True}


# ---------------------------------------------------------------------------
# Google sign-in (optional; configured only through environment variables)
# ---------------------------------------------------------------------------
def _google_state(state: str, locale: str) -> str:
    sig = hmac.new(get_hmac_key(), f"google:{state}:{locale}".encode(), hashlib.sha256).hexdigest()[:24]
    return f"{state}.{locale}.{sig}"


def _check_google_state(cookie_val: str | None, state: str) -> str | None:
    if not cookie_val:
        return None
    parts = cookie_val.split(".")
    if len(parts) != 3:
        return None
    st, locale, sig = parts
    expected = hmac.new(get_hmac_key(), f"google:{st}:{locale}".encode(), hashlib.sha256).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected) or not hmac.compare_digest(st, state or ""):
        return None
    return locale if locale in ("ar", "en") else "ar"


@router.get("/auth/google/start")
def google_start(request: Request, locale: str = "ar"):
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(503, {"code": "google_not_configured", "message": "Google sign-in is not configured."})
    state = secrets.token_urlsafe(18)
    loc = locale if locale in ("ar", "en") else "ar"
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": settings.google_redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "access_type": "online",
        "prompt": "select_account",
    }
    resp = RedirectResponse("https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(params), status_code=302)
    kwargs: dict = dict(key=GOOGLE_STATE_COOKIE, value=_google_state(state, loc), httponly=True, secure=settings.cookie_secure, samesite="lax", max_age=600, path="/")
    if settings.cookie_domain:
        kwargs["domain"] = settings.cookie_domain
    resp.set_cookie(**kwargs)
    return resp


@router.get("/auth/google/callback")
def google_callback(request: Request, code: str | None = None, state: str | None = None, error: str | None = None):
    if error or not code or not state:
        return RedirectResponse(f"{settings.app_origin}/ar/login?error=google", status_code=302)
    locale = _check_google_state(request.cookies.get(GOOGLE_STATE_COOKIE), state)
    if not locale:
        return RedirectResponse(f"{settings.app_origin}/ar/login?error=google_state", status_code=302)
    if not settings.google_client_id or not settings.google_client_secret:
        return RedirectResponse(f"{settings.app_origin}/{locale}/login?error=google_config", status_code=302)
    try:
        with httpx.Client(timeout=15.0) as client:
            tok = client.post("https://oauth2.googleapis.com/token", data={
                "code": code, "client_id": settings.google_client_id, "client_secret": settings.google_client_secret,
                "redirect_uri": settings.google_redirect_uri, "grant_type": "authorization_code",
            })
            if tok.status_code != 200:
                raise RuntimeError("token exchange failed")
            access = tok.json().get("access_token")
            info = client.get("https://openidconnect.googleapis.com/v1/userinfo", headers={"Authorization": f"Bearer {access}"})
            if info.status_code != 200:
                raise RuntimeError("userinfo failed")
            g = info.json()
        email = str(g.get("email") or "").strip().lower()
        if not email or not g.get("email_verified") or not is_valid_email(email):
            raise RuntimeError("email not verified")
        sub = str(g["sub"])
        name = clean_str(g.get("name") or email.split("@")[0], 80)
    except Exception as exc:
        log.warning("Google sign-in failed: %s", exc)
        return RedirectResponse(f"{settings.app_origin}/{locale}/login?error=google", status_code=302)

    with db(write=True) as conn:
        user = one(conn, "SELECT * FROM users WHERE google_sub = ?", (sub,))
        if not user:
            user = one(conn, "SELECT * FROM users WHERE email = ?", (email,))
            if user:
                # Link only by verified email; role is never changed by Google sign-in.
                conn.execute("UPDATE users SET google_sub = ?, email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?", (sub, now_iso(), now_iso(), user["id"]))
            else:
                uid = new_id(12)
                now = now_iso()
                conn.execute(
                    "INSERT INTO users(id, email, google_sub, name, role, locale, theme, notify_inapp, notify_email, notify_sms, email_verified_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (uid, email, sub, name, "REGISTERED", locale, "system", 1, 1, 0, now, now, now),
                )
                user = one(conn, "SELECT * FROM users WHERE id = ?", (uid,))
        token, expires = create_session(conn, user["id"], "public", request)
    resp = RedirectResponse(f"{settings.app_origin}/{locale}", status_code=302)
    set_session_cookie(resp, token, "public", expires)
    resp.delete_cookie(GOOGLE_STATE_COOKIE, path="/")
    return resp
