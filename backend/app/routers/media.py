"""Authenticated media delivery: HLS playlists/segments, progressive stream
fallback, artwork and waveform JSON. Published (READY) media is public; DRAFT /
FAILED / PROCESSING media is readable only with a staff session."""
from __future__ import annotations

import mimetypes
import re
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse, StreamingResponse

from ..config import settings
from ..db import one
from ..security import get_optional_staff

router = APIRouter(prefix="/api", tags=["media"])

SAFE_NAME = re.compile(r"^[A-Za-z0-9_.\-]+$")
HLS_TYPES = {".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t", ".m4s": "video/iso.segment", ".mp4": "audio/mp4", ".aac": "audio/aac"}


def _abs(raw: str | None) -> Path | None:
    if not raw:
        return None
    p = Path(raw)
    return p if p.is_absolute() else settings.data_dir / p


def _can_view(track: dict, staff: dict | None) -> bool:
    return track["status"] == "READY" or bool(staff)


def _require_track(request: Request, track_id: str, response: Response | None = None) -> tuple[dict, dict | None]:
    staff = get_optional_staff(request, response)
    with __import__("contextlib").nullcontext():
        pass
    from ..db import connect
    conn = connect()
    try:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    finally:
        conn.close()
    if not track:
        raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
    if not _can_view(track, staff):
        raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
    return track, staff


@router.get("/media/hls/{track_id}/{filename}")
def hls_file(track_id: str, filename: str, request: Request):
    if not SAFE_NAME.match(filename):
        raise HTTPException(400, {"code": "invalid_file", "message": "Invalid media file."})
    track, staff = _require_track(request, track_id)
    hls_dir = _abs(track.get("hls_dir"))
    if not hls_dir or not hls_dir.is_dir() or hls_dir.name != track_id:
        raise HTTPException(404, {"code": "media_not_found", "message": "Media not ready."})
    target = (hls_dir / filename).resolve()
    try:
        target.relative_to(hls_dir.resolve())
    except ValueError:
        raise HTTPException(400, {"code": "invalid_file", "message": "Invalid media file."})
    if not target.exists() or not target.is_file():
        raise HTTPException(404, {"code": "media_not_found", "message": "Media file not found."})
    ext = target.suffix.lower()
    media_type = HLS_TYPES.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
    cache = "public, max-age=600" if (track["status"] == "READY" and not staff) else "private, no-store"
    return FileResponse(str(target), media_type=media_type, headers={"Cache-Control": cache, "X-Content-Type-Options": "nosniff"})


def _range_response(path: Path, mime: str, range_header: str | None, cache: str):
    size = path.stat().st_size
    start, end = 0, size - 1
    status = 200
    if range_header:
        m = re.match(r"^bytes=(\d*)-(\d*)$", range_header.strip())
        if not m or (m.group(1) == "" and m.group(2) == ""):
            return Response(status_code=416, headers={"Content-Range": f"bytes */{size}", "Accept-Ranges": "bytes"})
        if m.group(1) == "":
            suffix = int(m.group(2))
            start = max(0, size - suffix)
            end = size - 1
        else:
            start = int(m.group(1))
            end = int(m.group(2)) if m.group(2) else size - 1
        if start >= size or end < start:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{size}", "Accept-Ranges": "bytes"})
        end = min(end, size - 1)
        status = 206

    def iter_file():
        with open(path, "rb") as fh:
            fh.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                chunk = fh.read(min(1024 * 128, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(end - start + 1),
        "Content-Range": f"bytes {start}-{end}/{size}" if status == 206 else f"bytes {start}-{end}/{size}",
        "Cache-Control": cache,
        "X-Content-Type-Options": "nosniff",
    }
    if status == 200:
        headers.pop("Content-Range", None)
    return StreamingResponse(iter_file(), status_code=status, media_type=mime, headers=headers)


@router.api_route("/media/stream/{track_id}", methods=["GET", "HEAD"])
def stream_master(track_id: str, request: Request):
    track, staff = _require_track(request, track_id)
    master = _abs(track.get("master_path"))
    if not master or not master.exists():
        raise HTTPException(404, {"code": "media_not_found", "message": "Media not ready."})
    mime = {"mp3": "audio/mpeg", "m4a": "audio/mp4", "mp4": "audio/mp4", "flac": "audio/flac", "ogg": "audio/ogg", "wav": "audio/wav", "aac": "audio/aac"}.get(track.get("format") or "mp3", "application/octet-stream")
    cache = "public, max-age=300" if (track["status"] == "READY" and not staff) else "private, no-store"
    if request.method == "HEAD":
        return Response(status_code=200, headers={"Content-Type": mime, "Accept-Ranges": "bytes", "Content-Length": str(master.stat().st_size), "Cache-Control": cache})
    return _range_response(master, mime, request.headers.get("range"), cache)


@router.get("/media/artwork/{track_id}")
def artwork(track_id: str, request: Request):
    track, staff = _require_track(request, track_id)
    path = _abs(track.get("artwork_path"))
    if not path or not path.exists():
        raise HTTPException(404, {"code": "artwork_not_found", "message": "No artwork for this recording."})
    mime = track.get("artwork_mime") or ("image/png" if path.suffix.lower() == ".png" else "image/jpeg")
    if track["status"] == "READY" and not staff:
        # Serializer artwork URLs carry ?v=<artwork sha prefix>; cache versioned
        # covers aggressively so repeated page views do not refetch them.
        cache = "public, max-age=31536000, immutable" if request.query_params.get("v") else "public, max-age=604800"
    else:
        cache = "private, no-store"
    headers = {"Cache-Control": cache}
    etag = f'"{track.get("artwork_sha256") or "none"}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={**headers, "ETag": etag})
    return FileResponse(str(path), media_type=mime, headers={**headers, "ETag": etag, "X-Content-Type-Options": "nosniff"})


@router.get("/media/waveform/{track_id}")
def waveform(track_id: str, request: Request):
    track, staff = _require_track(request, track_id)
    path = _abs(track.get("waveform_path"))
    if not path or not path.exists():
        raise HTTPException(404, {"code": "waveform_not_found", "message": "Waveform not ready."})
    cache = "public, max-age=3600" if (track["status"] == "READY" and not staff) else "private, no-store"
    return FileResponse(str(path), media_type="application/json", headers={"Cache-Control": cache})


@router.get("/performers/{performer_id}/photo")
def performer_photo(performer_id: str):
    from ..db import connect
    conn = connect()
    try:
        p = one(conn, "SELECT photo_path FROM performers WHERE id = ?", (performer_id,))
    finally:
        conn.close()
    if not p or not p.get("photo_path"):
        raise HTTPException(404, {"code": "photo_not_found", "message": "No photo."})
    path = _abs(p["photo_path"])
    if not path or not path.exists():
        raise HTTPException(404, {"code": "photo_not_found", "message": "No photo."})
    mime = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
    return FileResponse(str(path), media_type=mime, headers={"Cache-Control": "public, max-age=86400"})
