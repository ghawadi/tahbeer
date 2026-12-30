"""Runtime configuration for Tahbeer.

Every external dependency is optional and free: the platform runs fully
self-hosted with SQLite, local media tools and local speech recognition.
"""
from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = Path(__file__).resolve().parents[1]


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


class Settings:
    def __init__(self) -> None:
        self.env = os.getenv("TAHBEER_ENV", "development").strip().lower()
        self.production = self.env == "production"
        self.site_name = "Tahbeer"
        self.data_dir = Path(os.getenv("TAHBEER_DATA_DIR", str(BASE_DIR / "data"))).resolve()
        self.storage_dir = self.data_dir / "storage"
        self.keys_dir = self.data_dir / "keys"
        self.db_path = Path(os.getenv("TAHBEER_DB_PATH", str(self.data_dir / "tahbeer.db"))).resolve()
        self.static_dir = Path(os.getenv("TAHBEER_STATIC_DIR", str(BASE_DIR / "frontend" / "dist"))).resolve()
        self.seed_assets_dir = Path(os.getenv("TAHBEER_SEED_ASSETS", str(BASE_DIR / "seed_assets"))).resolve()

        default_origin = "https://tahbeer.ghawadi.com" if self.production else "http://localhost:8000"
        self.app_origin = os.getenv("TAHBEER_APP_ORIGIN", default_origin).rstrip("/")
        origins = os.getenv("TAHBEER_CORS_ORIGINS", self.app_origin)
        self.cors_origins = [o.strip().rstrip("/") for o in origins.split(",") if o.strip()]
        self.cookie_secure = _env_bool("TAHBEER_COOKIE_SECURE", self.production)
        self.cookie_domain = os.getenv("TAHBEER_COOKIE_DOMAIN") or None
        self.public_session_days = _env_int("TAHBEER_SESSION_DAYS", 30)
        self.staff_session_days = _env_int("TAHBEER_STAFF_SESSION_DAYS", 7)

        self.ffmpeg_bin = os.getenv("TAHBEER_FFMPEG", "ffmpeg")
        self.ffprobe_bin = os.getenv("TAHBEER_FFPROBE", "ffprobe")
        self.fpcalc_bin = os.getenv("TAHBEER_FPCALC", "fpcalc")
        self.vosk_model_path = os.getenv("TAHBEER_VOSK_MODEL", "")
        self.whisper_quran_model = os.getenv("TAHBEER_WHISPER_QURAN_MODEL", "")
        self.whisper_general_model = os.getenv("TAHBEER_WHISPER_GENERAL_MODEL", "")
        self.whisper_threads = max(1, _env_int("TAHBEER_WHISPER_THREADS", 4))
        self.whisper_workers = max(1, min(8, _env_int("TAHBEER_WHISPER_WORKERS", 2)))
        self.whisper_beam_size = max(1, _env_int("TAHBEER_WHISPER_BEAM", 3))
        self.worker_concurrency = max(1, min(16, _env_int("TAHBEER_WORKER_CONCURRENCY", 3)))
        self.ffmpeg_concurrency = max(1, min(16, _env_int("TAHBEER_FFMPEG_CONCURRENCY", max(2, min(6, os.cpu_count() or 2)))))
        self.mushaf_cdn = os.getenv("TAHBEER_MUSHAF_CDN", "https://cdn.quran.ws/svg/pages/v1.1.1")
        self.mushaf_editions = ["hafs-kfqc", "warsh-kfqc", "qalon-kfqc", "douri-kfqc", "shubah-kfqc"]

        self.max_upload_mb = _env_int("TAHBEER_MAX_UPLOAD_MB", 500)
        self.max_verify_mb = _env_int("TAHBEER_MAX_VERIFY_MB", 500)
        self.max_artwork_bytes = _env_int("TAHBEER_MAX_ARTWORK_BYTES", 5 * 1024 * 1024)
        self.max_section_items = 12
        self.max_playlist_items = 500
        self.max_playlists = 200
        self.max_batch_files = 50
        self.download_link_ttl_minutes = _env_int("TAHBEER_DOWNLOAD_TTL_MIN", 15)
        self.expose_auth_links = _env_bool("TAHBEER_EXPOSE_AUTH_LINKS", False)

        self.smtp_host = os.getenv("TAHBEER_SMTP_HOST", "")
        self.smtp_port = _env_int("TAHBEER_SMTP_PORT", 587)
        self.smtp_user = os.getenv("TAHBEER_SMTP_USER", "")
        self.smtp_password = os.getenv("TAHBEER_SMTP_PASSWORD", "")
        self.smtp_from = os.getenv("TAHBEER_SMTP_FROM", "Tahbeer <no-reply@tahbeer.local>")
        self.smtp_starttls = _env_bool("TAHBEER_SMTP_STARTTLS", True)
        self.sms_webhook_url = os.getenv("TAHBEER_SMS_WEBHOOK_URL", "")
        self.sms_webhook_token = os.getenv("TAHBEER_SMS_WEBHOOK_TOKEN", "")
        self.sms_email_gateway = os.getenv("TAHBEER_SMS_EMAIL_GATEWAY", "")

        self.google_client_id = os.getenv("TAHBEER_GOOGLE_CLIENT_ID", "")
        self.google_client_secret = os.getenv("TAHBEER_GOOGLE_CLIENT_SECRET", "")
        self.google_redirect_uri = os.getenv(
            "TAHBEER_GOOGLE_REDIRECT_URI", f"{self.app_origin}/api/auth/google/callback"
        )

        self.signing_key_env = os.getenv("TAHBEER_SIGNING_KEY_PEM", "")
        self.hmac_key_env = os.getenv("TAHBEER_HMAC_KEY", "")
        self.max_body_mb = _env_int("TAHBEER_MAX_BODY_MB", 520)
        self.default_admin_email = os.getenv("TAHBEER_ADMIN_EMAIL", "admin@tahbeer.local")
        self.default_admin_password = os.getenv("TAHBEER_ADMIN_PASSWORD", "TahbeerAdmin!2026")
        self.seed_demo = _env_bool("TAHBEER_SEED_DEMO", True)
        self.worker_enabled = _env_bool("TAHBEER_WORKER_ENABLED", True)
        self.log_level = os.getenv("TAHBEER_LOG_LEVEL", "INFO")
        self.retention_sweep_minutes = _env_int("TAHBEER_RETENTION_SWEEP_MIN", 60)
        self.recommendation_rebuild_minutes = _env_int("TAHBEER_RECS_REBUILD_MIN", 30)
        self.trending_rebuild_minutes = _env_int("TAHBEER_TRENDING_MIN", 10)

        # Make sure the tree exists early (keys, quarantine, masters, ...).
        for sub in [
            "",
            "keys",
            "tmp",
            "storage",
            "storage/quarantine",
            "storage/masters",
            "storage/public",
            "storage/public/hls",
            "storage/public/waveforms",
            "storage/public/artwork",
            "storage/downloads",
            "storage/evidence",
            "storage/performers",
            "storage/seed",
        ]:
            (self.data_dir / sub).mkdir(parents=True, exist_ok=True)

    def email_mode(self) -> str:
        return "smtp" if self.smtp_host else "log"

    def dev_links_enabled(self) -> bool:
        """Auth links are returned to the requester only in explicit dev-link
        mode, and never when a real SMTP server is configured."""
        if self.smtp_host:
            return False
        return (not self.production) or self.expose_auth_links

    @property
    def public_base(self) -> str:
        return self.app_origin.rstrip("/")


settings = Settings()


_ephemeral_hmac_key: bytes | None = None


def get_hmac_key() -> bytes:
    """Stable server-side secret for signed tokens and pseudonymisation."""
    global _ephemeral_hmac_key
    if settings.hmac_key_env:
        return settings.hmac_key_env.encode("utf-8")
    key_file = settings.keys_dir / "hmac.key"
    if key_file.exists():
        return key_file.read_bytes()
    if _ephemeral_hmac_key is None:
        if key_file.parent.exists():
            key = secrets.token_bytes(48)
            key_file.write_bytes(key)
            try:
                os.chmod(key_file, 0o600)
            except OSError:
                pass
            _ephemeral_hmac_key = key
        else:
            _ephemeral_hmac_key = secrets.token_bytes(48)
    return _ephemeral_hmac_key
