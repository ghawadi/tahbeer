"""In-app notifications and best-effort email/SMS delivery.

Email uses any free SMTP account (STARTTLS/SSL); SMS uses a free HTTP webhook
(e.g. a self-hosted Android SMS gateway) or a carrier email-to-SMS gateway.
When no provider is configured messages are retained as SKIPPED in the outbox
so the staff console can show what would have been delivered. Delivery
failures never fail the primary user action.
"""
from __future__ import annotations

import logging
import re
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

import httpx

from .config import settings
from .db import now_iso, one, rows
from .utils import iso, new_id, now_utc

log = logging.getLogger("tahbeer.notify")


def _smtp_send(to: str, subject: str, body: str) -> tuple[bool, str | None]:
    if not settings.smtp_host:
        return False, "smtp_not_configured"
    try:
        msg = EmailMessage()
        msg["Subject"] = subject[:250]
        msg["From"] = settings.smtp_from
        msg["To"] = to
        msg.set_content(body[:8000])
        port = settings.smtp_port
        if port == 465:
            with smtplib.SMTP_SSL(settings.smtp_host, port, timeout=18, context=ssl.create_default_context()) as smtp:
                if settings.smtp_user:
                    smtp.login(settings.smtp_user, settings.smtp_password)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(settings.smtp_host, port, timeout=18) as smtp:
                smtp.ehlo()
                if settings.smtp_starttls:
                    smtp.starttls(context=ssl.create_default_context())
                    smtp.ehlo()
                if settings.smtp_user:
                    smtp.login(settings.smtp_user, settings.smtp_password)
                smtp.send_message(msg)
        return True, None
    except Exception as exc:
        log.warning("SMTP delivery failed: %s", exc)
        return False, str(exc)[:250]


def _sms_send(phone: str, message: str) -> tuple[bool, str | None]:
    if not phone:
        return False, "no_phone"
    if settings.sms_webhook_url:
        try:
            headers = {"Content-Type": "application/json"}
            if settings.sms_webhook_token:
                headers["Authorization"] = f"Bearer {settings.sms_webhook_token}"
            resp = httpx.post(settings.sms_webhook_url, json={"to": phone, "message": message[:600]}, headers=headers, timeout=15, trust_env=False)
            if 200 <= resp.status_code < 300:
                return True, None
            return False, f"webhook_http_{resp.status_code}"
        except Exception as exc:
            log.warning("SMS webhook delivery failed: %s", exc)
            return False, str(exc)[:200]
    if settings.sms_email_gateway and settings.smtp_host:
        digits = re.sub(r"[^\d+]", "", phone)
        if digits.startswith("+"):
            digits = digits[1:]
        if digits:
            ok, err = _smtp_send(f"{digits}@{settings.sms_email_gateway}", "Tahbeer", message[:600])
            return (True, None) if ok else (False, err)
    return False, "sms_not_configured"


def send_auth_email(recipient: str, subject: str, body: str) -> str:
    """Send a transactional auth email (verification/reset). Returns delivery mode."""
    ok, err = _smtp_send(recipient, subject, body)
    if ok:
        return "smtp"
    log.info("Auth email in log mode for %s: %s", recipient, subject)
    return "log"


def create_notification(
    conn,
    user_id: str | None,
    ntype: str,
    title_ar: str,
    title_en: str,
    body_ar: str = "",
    body_en: str = "",
    link: str | None = None,
) -> str | None:
    """Create an in-app notification when enabled and queue email/SMS per the
    user's delivery preferences. Stored links are site-relative paths."""
    if not user_id:
        return None
    user = one(conn, "SELECT * FROM users WHERE id = ?", (user_id,))
    if not user:
        return None
    nid = None
    now = now_iso()
    if user.get("notify_inapp", 1):
        nid = new_id(12)
        conn.execute(
            "INSERT INTO notifications(id, user_id, type, title_ar, title_en, body_ar, body_en, link, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (nid, user_id, ntype, title_ar[:200], title_en[:200], body_ar[:2000], body_en[:2000], (link or "")[:500], now),
        )
    if user.get("notify_email", 1) and user.get("email"):
        conn.execute(
            "INSERT INTO notification_outbox(id, channel, recipient, subject, body, user_id, notification_id, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (new_id(12), "email", user["email"], title_en[:200], f"{title_ar}\n\n{body_ar}\n\n---\n{title_en}\n\n{body_en}", user_id, nid, "QUEUED", now),
        )
    if user.get("notify_sms", 0) and user.get("phone"):
        conn.execute(
            "INSERT INTO notification_outbox(id, channel, recipient, subject, body, user_id, notification_id, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (new_id(12), "sms", user["phone"], "", f"{title_ar}: {body_ar}"[:600], user_id, nid, "QUEUED", now),
        )
    return nid


def queue_contact_message(conn, *, email: str | None, phone: str | None, subject: str, body: str, user_id: str | None = None) -> None:
    """Queue email/SMS for a guest contact or external recipient."""
    now = now_iso()
    if email:
        conn.execute(
            "INSERT INTO notification_outbox(id, channel, recipient, subject, body, user_id, status, created_at) VALUES (?,?,?,?,?,?,?,?)",
            (new_id(12), "email", email.strip()[:200], subject[:200], body[:4000], user_id, "QUEUED", now),
        )
    if phone:
        conn.execute(
            "INSERT INTO notification_outbox(id, channel, recipient, subject, body, user_id, status, created_at) VALUES (?,?,?,?,?,?,?,?)",
            (new_id(12), "sms", phone.strip()[:40], "", f"{subject}: {body}"[:600], user_id, "QUEUED", now),
        )


def process_outbox(limit: int = 40) -> dict:
    """Deliver queued outbox items. Idempotent per row; failures recorded."""
    from .db import db

    counts = {"sent": 0, "skipped": 0, "failed": 0}
    with db(write=True) as conn:
        queued = rows(conn, "SELECT * FROM notification_outbox WHERE status = 'QUEUED' ORDER BY created_at LIMIT ?", (min(100, max(1, limit)),))
        for item in queued:
            if item["channel"] == "email":
                ok, err = _smtp_send(item["recipient"], item["subject"] or "Tahbeer", item["body"])
                if ok:
                    status = "SENT"
                elif err == "smtp_not_configured":
                    status = "SKIPPED"
                else:
                    status = "FAILED"
            else:
                ok, err = _sms_send(item["recipient"], item["body"])
                if ok:
                    status = "SENT"
                elif err in ("sms_not_configured", "no_phone"):
                    status = "SKIPPED"
                else:
                    status = "FAILED"
            conn.execute(
                "UPDATE notification_outbox SET status = ?, error = ?, sent_at = ? WHERE id = ? AND status = 'QUEUED'",
                (status, (err or "")[:250] or None, now_iso() if status in ("SENT", "SKIPPED") else None, item["id"]),
            )
            counts[{"SENT": "sent", "SKIPPED": "skipped", "FAILED": "failed"}[status]] += 1
    return counts


def deliver_outbox_best_effort(limit: int = 30) -> None:
    try:
        process_outbox(limit)
    except Exception as exc:  # pragma: no cover
        log.warning("outbox delivery attempt failed: %s", exc)
