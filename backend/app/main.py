"""Tahbeer FastAPI entry point: hardened middleware, API routers, SPA shell
and background worker lifecycle."""
from __future__ import annotations

import json
import logging
import mimetypes
import os
import re
import traceback
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import jobs, seed
from .analytics import record_error
from .config import settings
from .db import init_db
from .routers import auth as auth_router
from .routers import library as library_router
from .routers import media as media_router
from .routers import public as public_router
from .routers import staff_admin, staff_content
from .security import check_rate_limit, client_ip, is_admin_staff_request

logging.basicConfig(level=getattr(logging, settings.log_level.upper(), logging.INFO), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("tahbeer.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    try:
        seed.seed_all()
    except Exception:
        log.exception("seeding failed; continuing with existing data")
    if settings.worker_enabled:
        jobs.start_worker()
    else:
        log.warning("background worker disabled by TAHBEER_WORKER_ENABLED")
    yield
    if settings.worker_enabled:
        jobs.stop_worker(timeout=20.0)


app = FastAPI(title="Tahbeer API", version="1.0.0", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

ALLOWED_ORIGINS = set(settings.cors_origins) | {settings.app_origin.rstrip("/")}
CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob: https://cdn.quran.ws https://*.tile.openstreetmap.org https://tile.openstreetmap.org; "
    "media-src 'self' blob:; "
    "connect-src 'self' https://cdn.quran.ws; "
    "font-src 'self' data:; "
    "worker-src 'self' blob:; "
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; manifest-src 'self'"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_ORIGINS),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-Requested-With"],
    expose_headers=["Content-Disposition", "Content-Range", "Retry-After", "X-Robots-Tag"],
    max_age=600,
)


def _error_payload(code: str, message: str, extra: dict | None = None) -> dict:
    err = {"code": code, "message": message}
    if extra:
        err.update(extra)
    return {"error": err, "detail": message}


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    detail = exc.detail
    if isinstance(detail, dict):
        payload = _error_payload(str(detail.get("code") or "http_error"), str(detail.get("message") or "Request failed"), {k: v for k, v in detail.items() if k not in ("code", "message")})
    else:
        payload = _error_payload("http_error", str(detail or "Request failed"))
    headers = dict(getattr(exc, "headers", None) or {})
    return JSONResponse(payload, status_code=exc.status_code, headers=headers)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    fields = []
    for err in exc.errors()[:20]:
        fields.append({"loc": [str(x) for x in err.get("loc", [])], "msg": str(err.get("msg", ""))[:200], "type": str(err.get("type", ""))})
    return JSONResponse(_error_payload("validation_error", "Invalid request data.", {"fields": fields}), status_code=422)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    surf = "staff" if request.url.path.startswith("/api/staff") else "public"
    tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))[-4000:]
    record_error(surf, type(exc).__name__, str(exc) or "Internal server error", request.url.path, tb)
    log.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(_error_payload("internal_error", "An unexpected error occurred. Please try again."), status_code=500)


@app.middleware("http")
async def security_and_limits(request: Request, call_next):
    path = request.url.path
    method = request.method.upper()

    # Request body size guard (Content-Length) — batch-add is allowed a larger envelope;
    # admin batch-add has no total request-size limit.
    cl = request.headers.get("content-length")
    if cl and path.startswith("/api/"):
        try:
            size = int(cl)
        except ValueError:
            size = 0
        if path == "/api/staff/batch-add" and is_admin_staff_request(request):
            limit_mb = 0
        else:
            limit_mb = 2600 if path == "/api/staff/batch-add" else settings.max_body_mb
        if limit_mb and size > limit_mb * 1024 * 1024:
            return JSONResponse(_error_payload("payload_too_large", "Request body is too large."), status_code=413)

    # Explicit-origin enforcement for credentialed, state-changing requests.
    if method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("origin")
        if origin:
            o = origin.rstrip("/")
            if o not in ALLOWED_ORIGINS:
                return JSONResponse(_error_payload("origin_not_allowed", "This origin is not allowed to make credentialed requests."), status_code=403)
        else:
            sfs = (request.headers.get("sec-fetch-site") or "").lower()
            if sfs == "cross-site":
                return JSONResponse(_error_payload("origin_not_allowed", "Cross-site state-changing requests are not allowed."), status_code=403)

    # Rate limits (global + route-specific).
    if path.startswith("/api/") and method != "OPTIONS":
        ok, retry = check_rate_limit(request)
        if not ok:
            return JSONResponse(_error_payload("rate_limited", "Too many requests. Please slow down."), status_code=429, headers={"Retry-After": str(retry)})

    try:
        response: Response = await call_next(request)
    except Exception:
        raise

    headers = response.headers
    headers.setdefault("X-Content-Type-Options", "nosniff")
    headers.setdefault("X-Frame-Options", "DENY")
    headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()")
    headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    headers.setdefault("Content-Security-Policy", CSP)
    if settings.production:
        headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    # Non-production deployments are always noindex.
    if not settings.production:
        headers.setdefault("X-Robots-Tag", "noindex, nofollow")
    elif path.startswith("/api/") or "/staff" in path:
        headers.setdefault("X-Robots-Tag", "noindex, nofollow")
    return response


for r in (auth_router.router, public_router.router, library_router.router, media_router.router, staff_content.router, staff_admin.router):
    app.include_router(r)


# ---------------------------------------------------------------------------
# SEO helpers & SPA shell
# ---------------------------------------------------------------------------
@app.get("/robots.txt", include_in_schema=False)
def robots_txt():
    if settings.production:
        body = f"User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /*/staff\nDisallow: /*/staff/\nDisallow: /*/settings\nDisallow: /*/notifications\nDisallow: /*/library\nDisallow: /*/my-uploads\nDisallow: /*/upload\nSitemap: {settings.app_origin}/sitemap.xml\n"
    else:
        body = "User-agent: *\nDisallow: /\n"
    return PlainTextResponse(body, headers={"Cache-Control": "public, max-age=3600" if settings.production else "no-store"})


@app.get("/manifest.webmanifest", include_in_schema=False)
def manifest():
    return JSONResponse({
        "name": "تحبير — Tahbeer", "short_name": "تحبير", "description": "مكتبة صوتية إسلامية منسّقة يراجعها فريق التحرير", "lang": "ar", "dir": "rtl",
        "start_url": "/ar", "display": "standalone", "background_color": "#071a1c", "theme_color": "#0b4f4a",
        "icons": [{"src": "/icon-192.png", "sizes": "192x192", "type": "image/png"}, {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png"}],
    })


@app.get("/sitemap.xml", include_in_schema=False)
def sitemap():
    if not settings.production:
        return PlainTextResponse("Not available", status_code=404)
    from .db import connect, rows
    conn = connect()
    try:
        tracks = rows(conn, "SELECT id, slug, updated_at FROM tracks WHERE status = 'READY' LIMIT 5000")
        performers = rows(conn, "SELECT id, updated_at FROM performers LIMIT 2000")
    finally:
        conn.close()
    base = settings.app_origin

    def enc(path: str) -> str:
        return quote(path, safe="/:")

    urls = []
    for loc in ("ar", "en"):
        for p in ("", "/browse", "/performers", "/map", "/timeline", "/mushaf", "/hadith", "/verify", "/feedback", "/corrections"):
            urls.append((enc(f"{base}/{loc}{p}"), "weekly", "1.0" if p == "" else "0.7"))
        for t in tracks:
            urls.append((enc(f"{base}/{loc}/tracks/{t['slug']}"), "weekly", "0.8"))
        for p in performers:
            urls.append((enc(f"{base}/{loc}/performers/{p['id']}"), "monthly", "0.5"))
    body = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "\n".join(
        f"  <url><loc>{loc_url.replace('&', '&amp;')}</loc><changefreq>{cf}</changefreq><priority>{pr}</priority></url>" for loc_url, cf, pr in urls
    ) + "\n</urlset>\n"
    return Response(body, media_type="application/xml", headers={"Cache-Control": "public, max-age=3600"})


DIST = settings.static_dir
if (DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(DIST / "assets")), name="assets")


@app.get("/", include_in_schema=False)
def root_redirect():
    return RedirectResponse("/ar", status_code=302)


INDEX_HTML = DIST / "index.html"
_EN_TITLE = "Tahbeer · تحبير — Curated Islamic Vocal Library"
_EN_DESCRIPTION = (
    "Tahbeer is an Arabic-first, bilingual library of curated Islamic vocal audio: "
    "Quran recitations, nasheeds, huda, adhan, duaa and hadith recordings — editorially reviewed with signed provenance."
)


def _spa_shell_html(full_path: str) -> bytes:
    """Return the SPA shell, localized in the HTML head for English routes."""
    raw = INDEX_HTML.read_text(encoding="utf-8")
    if full_path == "en" or full_path.startswith("en/"):
        raw = raw.replace('<html lang="ar" dir="rtl"', '<html lang="en" dir="ltr"', 1)
        raw = re.sub(r"<title>.*?</title>", f"<title>{_EN_TITLE}</title>", raw, count=1, flags=re.S)
        desc = _EN_DESCRIPTION.replace("&", "&amp;").replace('"', "&quot;")
        raw = re.sub(r'(<meta name="description" content=")[^"]*(")', lambda m: m.group(1) + desc + m.group(2), raw, count=1)
    return raw.encode("utf-8")


@app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
def spa_fallback(full_path: str, request: Request):
    if full_path.startswith("api/") or full_path == "api":
        return JSONResponse(_error_payload("not_found", "API route not found."), status_code=404)
    if not INDEX_HTML.exists():
        return PlainTextResponse("Tahbeer frontend has not been built yet. Run `npm run build` in frontend/.", status_code=503)
    # Serve real files at the dist root (favicon, theme-init.js, icons, etc.).
    if full_path:
        candidate = (DIST / full_path).resolve()
        try:
            candidate.relative_to(DIST.resolve())
            if candidate.is_file() and candidate.name != "index.html":
                ext = candidate.suffix.lower()
                media = mimetypes.guess_type(str(candidate))[0] or "application/octet-stream"
                cache = "public, max-age=86400" if ext in (".png", ".svg", ".ico", ".webp", ".jpg", ".woff2", ".css", ".js") else "no-cache"
                return FileResponse(str(candidate), media_type=media, headers={"Cache-Control": cache})
        except ValueError:
            pass
    # SPA shell (HTML no-cache; hashed assets are immutable via /assets mount).
    # The head is localized server-side for /en routes so crawlers and first paint
    # see the right lang/dir/title/description before hydration.
    html = _spa_shell_html(full_path)
    cache = {"Cache-Control": "no-cache, no-store, must-revalidate"}
    if request.method == "HEAD":
        return Response(b"", media_type="text/html; charset=utf-8", headers={**cache, "Content-Length": str(len(html))})
    return Response(html, media_type="text/html; charset=utf-8", headers=cache)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host="0.0.0.0", port=int(os.getenv("PORT", "8000")), proxy_headers=True, forwarded_allow_ips="*")
