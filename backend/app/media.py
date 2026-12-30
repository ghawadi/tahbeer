"""Audio probing, validation, normalization, adaptive HLS renditions, waveform
generation, artwork validation and SSRF-safe remote artwork fetching."""
from __future__ import annotations

import base64
import hashlib
import io
import ipaddress
import json
import logging
import math
import os
import re
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
import numpy as np
from PIL import Image, UnidentifiedImageError

from .config import settings
from .locks import ffmpeg_slot, whisper_slot
from .tagging import engine_from_format_name, extension_for_engine, mime_for_engine, resolve_engine

log = logging.getLogger("tahbeer.media")

ALLOWED_ARTWORK_MIME = {"image/jpeg": "jpg", "image/png": "png"}
MAX_AUDIO_SECONDS = 6 * 3600.0


def run(cmd: list[str], timeout: int = 180, cwd: str | None = None) -> subprocess.CompletedProcess:
    exe = Path(str(cmd[0])).name.lower()
    if "ffmpeg" in exe and "ffprobe" not in exe:
        with ffmpeg_slot():
            return subprocess.run(cmd, capture_output=True, timeout=timeout, cwd=cwd)
    return subprocess.run(cmd, capture_output=True, timeout=timeout, cwd=cwd)


# ---------------------------------------------------------------------------
# Probing and validation
# ---------------------------------------------------------------------------
def ffprobe_json(path: str | Path) -> dict:
    cmd = [settings.ffprobe_bin, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)]
    proc = run(cmd, timeout=60)
    if proc.returncode != 0:
        raise ValueError("الملف ليس ملفاً صوتياً صالحاً / File is not valid audio")
    try:
        return json.loads(proc.stdout.decode("utf-8", "replace"))
    except ValueError as exc:
        raise ValueError("ffprobe returned invalid data") from exc


def engine_from_format(format_name: str) -> str | None:
    fmt = (format_name or "").lower()
    if "mp3" in fmt:
        return "mp3"
    if "flac" in fmt:
        return "flac"
    if "ogg" in fmt:
        return "ogg"
    if "wav" in fmt or "wave" in fmt:
        return "wav"
    if "aac" in fmt or "adts" in fmt:
        return "aac"
    if any(x in fmt for x in ("mp4", "m4a", "mov", "3gp", "mj2")):
        return "mp4"
    return None


def probe_audio(path: str | Path, original_filename: str = "") -> dict:
    """Validate by real container/stream probing, never by file extension."""
    data = ffprobe_json(path)
    fmt = data.get("format") or {}
    streams = data.get("streams") or []
    audio_streams = [s for s in streams if s.get("codec_type") == "audio"]
    if not audio_streams:
        raise ValueError("لا يحتوي الملف على مسار صوتي / File has no audio stream")
    engine = engine_from_format(fmt.get("format_name", ""))
    if not engine:
        raise ValueError("صيغة الصوت غير مدعومة / Unsupported audio format")
    a = audio_streams[0]
    duration = 0.0
    for raw in (fmt.get("duration"), a.get("duration")):
        try:
            duration = float(raw)
            if duration > 0:
                break
        except (TypeError, ValueError):
            continue
    if duration <= 0.05:
        raise ValueError("التسجيل قصير جداً أو تالف / Recording is empty or corrupt")
    if duration > MAX_AUDIO_SECONDS:
        raise ValueError("التسجيل أطول من الحد المسموح / Recording exceeds the maximum duration")
    ext = extension_for_engine(engine)
    if engine == "mp4" and str(original_filename).lower().endswith(".mp4"):
        ext = "mp4"
    try:
        size = int(fmt.get("size") or os.path.getsize(path))
    except OSError:
        size = 0
    bitrate = None
    for raw in (fmt.get("bit_rate"), a.get("bit_rate")):
        try:
            bitrate = int(raw)
            if bitrate > 0:
                break
        except (TypeError, ValueError):
            continue
    codec = str(a.get("codec_name") or "")
    # Reject containers that merely carry an unsupported codec family.
    if not codec:
        raise ValueError("تعذر تحديد ترميز الصوت / Could not determine audio codec")
    return {
        "engine": engine,
        "extension": ext,
        "mime": mime_for_engine(engine, ext),
        "format_name": fmt.get("format_name", ""),
        "duration_sec": round(duration, 3),
        "bitrate": bitrate,
        "sample_rate": int(a.get("sample_rate") or 0) or None,
        "channels": int(a.get("channels") or 0) or None,
        "codec": codec,
        "file_size": size,
        "has_video": any(s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic") for s in streams),
        "tags": {str(k): str(v)[:500] for k, v in (fmt.get("tags") or {}).items()},
        "stream_tags": {str(k): str(v)[:500] for k, v in (a.get("tags") or {}).items()},
        "raw": {
            "format_name": fmt.get("format_name"),
            "major_brand": fmt.get("tags", {}).get("major_brand"),
            "codec": codec,
            "profile": a.get("profile"),
        },
    }


def snapshot_original_tags(path: str | Path, engine: str | None = None) -> dict:
    """Snapshot tags as found in the uploaded original (for reviewer context)."""
    snapshot: dict[str, Any] = {"format": engine or resolve_engine(path), "tags": []}
    try:
        eng = snapshot["format"]
        tmp = None
        if eng == "aac":
            from .tagging import _aac_split_id3, _id3_from_bytes
            raw = Path(path).read_bytes()
            _, id3_raw = _aac_split_id3(raw)
            tags = _id3_from_bytes(id3_raw)
        elif eng == "mp3":
            from mutagen.mp3 import MP3
            tags = MP3(str(path)).tags
        elif eng == "wav":
            from mutagen.wave import WAVE
            tags = WAVE(str(path)).tags
        elif eng == "flac":
            from mutagen.flac import FLAC
            fl = FLAC(str(path))
            tags = fl.tags
            snapshot["pictures"] = len(fl.pictures)
        elif eng == "ogg":
            from mutagen.oggvorbis import OggVorbis
            tags = OggVorbis(str(path)).tags
        elif eng == "mp4":
            from mutagen.mp4 import MP4
            tags = MP4(str(path)).tags
        else:
            tags = None
        if tags:
            def _fmt(v: Any) -> str:
                if isinstance(v, (bytes, bytearray)):
                    try:
                        return bytes(v).decode("utf-8").strip("\x00 ")
                    except UnicodeDecodeError:
                        return bytes(v).decode("latin-1", "replace").strip("\x00 ")
                if isinstance(v, (list, tuple)):
                    return " / ".join(x for x in (_fmt(x) for x in v[:8]) if x)
                return str(v).replace("\x00", "").strip()

            items: list[dict] = []
            for key in list(tags.keys())[:120]:
                key_s = str(key)
                val = tags.get(key)
                if key_s.lower() in ("trkn", "disk"):
                    text = _fmt(val)
                    m = re.search(r"\d+", text)
                    if m:
                        text = m.group(0)
                else:
                    text = _fmt(val)[:400]
                if not text:
                    continue
                items.append({"key": key_s[:80], "value": text})
            snapshot["tags"] = items
    except Exception as exc:
        snapshot["error"] = str(exc)[:200]
    return snapshot


# ---------------------------------------------------------------------------
# Processing: normalize, artwork, HLS, waveform
# ---------------------------------------------------------------------------
def normalize_master(src: str | Path, dst_dir: str | Path, engine: str) -> tuple[str, str]:
    """Produce a loudness-normalised master in the same container family,
    stripping all source metadata. Returns (path, extension)."""
    dst_dir = Path(dst_dir)
    dst_dir.mkdir(parents=True, exist_ok=True)
    ext = extension_for_engine(engine)
    dst = dst_dir / f"master.{ext}"
    tmp = dst_dir / f"master.tmp.{ext}"
    base = [settings.ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(src), "-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1"]
    loud = "loudnorm=I=-16:TP=-1.5:LRA=11"
    if engine == "mp3":
        tail = ["-af", loud, "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "2", "-id3v2_version", "4", "-write_id3v1", "0"]
    elif engine == "mp4":
        tail = ["-af", loud, "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2", "-movflags", "+faststart"]
    elif engine == "flac":
        tail = ["-af", loud, "-c:a", "flac", "-compression_level", "5", "-ar", "44100", "-ac", "2"]
    elif engine == "ogg":
        tail = ["-af", loud, "-c:a", "libvorbis", "-q:a", "6", "-ar", "44100", "-ac", "2"]
    elif engine == "wav":
        tail = ["-af", loud, "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2"]
    elif engine == "aac":
        tail = ["-af", loud, "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-ac", "2", "-f", "adts"]
    else:
        raise ValueError(f"Unsupported engine {engine}")
    proc = run(base + tail + [str(tmp)], timeout=900)
    if proc.returncode != 0 or not tmp.exists() or tmp.stat().st_size == 0:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise RuntimeError("Loudness normalization failed: " + proc.stderr.decode("utf-8", "replace")[:300])
    os.replace(tmp, dst)
    return str(dst), ext


def generate_hls(master_path: str | Path, out_dir: str | Path, duration: float) -> str:
    """Create 64k / 128k / 192k AAC HLS variants and a master playlist."""
    out_dir = Path(out_dir)
    if out_dir.exists():
        shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    segment_time = 6 if duration > 30 else 4
    variants = [("low", "64k", 64000), ("medium", "128k", 128000), ("high", "192k", 192000)]

    def _encode_variant(name: str, bitrate: str) -> None:
        playlist = out_dir / f"{name}.m3u8"
        cmd = [
            settings.ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(master_path),
            "-map", "0:a:0", "-vn", "-sn", "-dn", "-map_metadata", "-1",
            "-c:a", "aac", "-b:a", bitrate, "-ac", "2", "-ar", "44100",
            "-f", "hls", "-hls_time", str(segment_time), "-hls_playlist_type", "vod",
            "-hls_flags", "independent_segments", "-hls_segment_type", "mpegts",
            "-hls_segment_filename", str(out_dir / f"{name}_%05d.ts"),
            str(playlist),
        ]
        proc = run(cmd, timeout=1200)
        if proc.returncode != 0 or not playlist.exists():
            raise RuntimeError(f"HLS rendition {name} failed: " + proc.stderr.decode("utf-8", "replace")[:300])

    with ThreadPoolExecutor(max_workers=len(variants), thread_name_prefix="tb-hls") as pool:
        futures = [pool.submit(_encode_variant, name, bitrate) for name, bitrate, _bandwidth in variants]
        for future in futures:
            future.result()
    master = out_dir / "master.m3u8"
    lines = ["#EXTM3U", "#EXT-X-VERSION:3", "#EXT-X-INDEPENDENT-SEGMENTS"]
    for name, _bitrate, bandwidth in variants:
        lines.append(f'#EXT-X-STREAM-INF:BANDWIDTH={bandwidth},AVERAGE-BANDWIDTH={bandwidth},CODECS="mp4a.40.2",NAME="{name}"')
        lines.append(f"{name}.m3u8")
    master.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return str(master)


def compute_waveform(path: str | Path, duration: float | None = None, buckets: int = 720) -> dict:
    """RMS envelope computed from decoded PCM (presentation-ready peaks)."""
    from .tagging import decode_pcm

    raw = decode_pcm(path, 8000, 1)
    samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if len(samples) == 0:
        return {"version": 1, "duration_ms": int((duration or 0) * 1000), "peaks": [0.0] * buckets}
    if duration is None:
        duration = len(samples) / 8000.0
    # Cap buckets for tiny recordings and avoid empty buckets.
    buckets = max(24, min(buckets, max(24, len(samples) // 16)))
    edges = np.linspace(0, len(samples), buckets + 1).astype(int)
    peaks: list[float] = []
    global_max = 1e-6
    for i in range(buckets):
        seg = samples[edges[i]:max(edges[i] + 1, edges[i + 1])]
        rms = float(np.sqrt(np.mean(seg * seg))) if len(seg) else 0.0
        peaks.append(rms)
        global_max = max(global_max, rms)
    norm = [round(min(1.0, (p / global_max) ** 0.75), 4) for p in peaks]
    return {"version": 1, "duration_ms": int(round(duration * 1000)), "peaks": norm}


def save_waveform(waveform: dict, path: str | Path) -> str:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(waveform, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, p)
    return str(p)


# ---------------------------------------------------------------------------
# Artwork
# ---------------------------------------------------------------------------
def validate_artwork_bytes(data: bytes, max_bytes: int | None = None) -> tuple[str, str]:
    """Validate uploaded/remote artwork as a real JPEG/PNG image. Bytes are kept
    unchanged so the embedded artwork digest always equals the source digest."""
    limit = max_bytes if max_bytes is not None else settings.max_artwork_bytes
    if not data:
        raise ValueError("ملف الصورة فارغ / Artwork file is empty")
    if len(data) > limit:
        raise ValueError("حجم الصورة أكبر من الحد المسموح / Artwork is too large")
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        mime, ext = "image/png", "png"
    elif data[:3] == b"\xff\xd8\xff":
        mime, ext = "image/jpeg", "jpg"
    else:
        raise ValueError("الصورة يجب أن تكون JPEG أو PNG / Artwork must be JPEG or PNG")
    try:
        with Image.open(io.BytesIO(data)) as img:
            img.verify()
        with Image.open(io.BytesIO(data)) as img:
            img.load()
            w, h = img.size
            if w < 16 or h < 16 or w > 10000 or h > 10000:
                raise ValueError("أبعاد الصورة غير مقبولة / Artwork dimensions are not acceptable")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        if isinstance(exc, ValueError) and "dimensions" in str(exc).lower():
            raise
        raise ValueError("ملف الصورة تالف / Artwork image is corrupt") from exc
    return mime, ext


def artwork_path_for(artwork_dir: str | Path, key: str, ext: str) -> str:
    d = Path(artwork_dir)
    d.mkdir(parents=True, exist_ok=True)
    return str(d / f"{key}.{ext}")


def is_forbidden_ip(ip_text: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_text)
    except ValueError:
        return True
    return bool(
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
        or (isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None and (ip.ipv4_mapped.is_private or ip.ipv4_mapped.is_loopback))
    )


def _validate_remote_url(url: str) -> tuple[str, str]:
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise ValueError("رابط الصورة يجب أن يستخدم HTTPS / Remote artwork URL must use HTTPS")
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("رابط الصورة غير صالح / Invalid remote artwork URL")
    if parsed.port not in (None, 443):
        raise ValueError("منفذ رابط الصورة غير مسموح / Remote artwork port is not allowed")
    try:
        infos = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError("تعذر حل اسم مضيف الصورة / Could not resolve artwork host") from exc
    addresses = {info[4][0] for info in infos}
    if not addresses or any(is_forbidden_ip(addr) for addr in addresses):
        raise ValueError("عنوان الصورة محظور / Remote artwork address is blocked")
    host = parsed.hostname
    return host, addresses.pop() if len(addresses) == 1 else host


def fetch_remote_artwork(url: str) -> tuple[bytes, str, str]:
    """HTTPS-only, size-capped, image-only fetch that blocks private, loopback
    and reserved addresses at every redirect hop."""
    current = url.strip()
    for _hop in range(4):
        _validate_remote_url(current)
        try:
            with httpx.Client(follow_redirects=False, timeout=httpx.Timeout(12.0, connect=6.0), trust_env=False) as client:
                with client.stream("GET", current, headers={"User-Agent": "TahbeerArtwork/1.0", "Accept": "image/jpeg,image/png"}) as resp:
                    if resp.status_code in (301, 302, 303, 307, 308):
                        loc = resp.headers.get("location")
                        if not loc:
                            raise ValueError("إعادة توجيه غير صالحة / Invalid artwork redirect")
                        current = urljoin(current, loc)
                        continue
                    if resp.status_code != 200:
                        raise ValueError("تعذر جلب الصورة / Could not fetch remote artwork")
                    ctype = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
                    if ctype and ctype not in ("image/jpeg", "image/png", "application/octet-stream"):
                        raise ValueError("المحتوى البعيد ليس صورة / Remote content is not an image")
                    try:
                        length = int(resp.headers.get("content-length") or 0)
                    except ValueError:
                        length = 0
                    if length and length > settings.max_artwork_bytes:
                        raise ValueError("حجم الصورة أكبر من الحد المسموح / Artwork is too large")
                    buf = bytearray()
                    for chunk in resp.iter_bytes(65536):
                        buf += chunk
                        if len(buf) > settings.max_artwork_bytes:
                            raise ValueError("حجم الصورة أكبر من الحد المسموح / Artwork is too large")
                    data = bytes(buf)
                    mime, _ext = validate_artwork_bytes(data)
                    return data, mime, "remote"
        except httpx.HTTPError as exc:
            raise ValueError("تعذر الاتصال بمصدر الصورة / Could not reach artwork source") from exc
    raise ValueError("عدد كبير من إعادات التوجيه / Too many artwork redirects")


# ---------------------------------------------------------------------------
# Breath intervals & lightweight acoustic features
# ---------------------------------------------------------------------------
def voiced_intervals(path: str | Path, duration: float | None = None, silence_ratio: float = 0.06, min_silence_ms: int = 280) -> list[tuple[int, int]]:
    """Return breath-continuity intervals (start_ms, end_ms) from PCM energy."""
    from .tagging import decode_pcm

    raw = decode_pcm(path, 8000, 1)
    samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    total_ms = int(round((duration or (len(samples) / 8000.0)) * 1000))
    if len(samples) == 0:
        return []
    frame = 400  # 50 ms
    hop = 400
    n = len(samples) // frame
    if n == 0:
        return [(0, total_ms)]
    frames = samples[:n * frame].reshape(n, frame)
    rms = np.sqrt(np.mean(frames * frames, axis=1))
    peak = float(np.percentile(rms, 92)) or 1e-6
    threshold = peak * silence_ratio
    voiced = rms > threshold
    intervals: list[tuple[int, int]] = []
    start = None
    for i, v in enumerate(voiced):
        if v and start is None:
            start = i
        elif not v and start is not None:
            intervals.append((start * hop * 1000 // 8000, i * hop * 1000 // 8000))
            start = None
    if start is not None:
        intervals.append((start * hop * 1000 // 8000, min(total_ms, n * hop * 1000 // 8000)))
    if not intervals:
        return [(0, total_ms)]
    # Merge short pauses (< min_silence_ms) and drop tiny blips.
    merged: list[tuple[int, int]] = []
    for a, b in intervals:
        if b - a < 80:
            continue
        if merged and a - merged[-1][1] < min_silence_ms:
            merged[-1] = (merged[-1][0], b)
        else:
            merged.append((a, b))
    return merged or [(0, total_ms)]


MAQAM_TEMPLATES: dict[str, list[int]] = {
    # Quarter-tone steps above the tonic (24 steps per octave), 7 distinct degrees.
    "رست": [0, 4, 7, 10, 14, 18, 21],
    "بيات": [0, 3, 6, 10, 14, 16, 20],
    "صبا": [0, 3, 6, 8, 14, 16, 20],
    "سيكا": [0, 3, 7, 11, 14, 17, 21],
    "حجاز": [0, 2, 8, 10, 14, 16, 20],
    "نهاوند": [0, 4, 6, 10, 14, 16, 22],
    "عجم": [0, 4, 8, 10, 14, 18, 22],
    "كرد": [0, 2, 6, 10, 14, 16, 20],
}
_MAQAM_DEGREE_WEIGHTS = [1.35, 0.95, 1.30, 1.05, 1.15, 0.80, 0.85]


def _f0_track(samples: "np.ndarray", sr: int = 16000, max_seconds: float = 150.0):
    """Track fundamental frequency for voiced monophonic frames (autocorrelation)."""
    import numpy as np

    x = samples[: int(sr * max_seconds)]
    frame = 640  # 40 ms
    hop = 320    # 20 ms
    if len(x) < frame * 3:
        return np.zeros(0, dtype=np.float32), np.zeros(0, dtype=np.float32)
    starts = range(0, len(x) - frame + 1, hop)
    rms = np.array([float(np.sqrt(np.mean(x[i:i + frame] ** 2))) for i in starts], dtype=np.float32)
    if not len(rms):
        return np.zeros(0, dtype=np.float32), np.zeros(0, dtype=np.float32)
    p90 = float(np.percentile(rms, 90))
    if p90 <= 1e-5:
        return np.zeros(0, dtype=np.float32), np.zeros(0, dtype=np.float32)
    threshold = max(0.002, p90 * 0.16)
    win = np.hanning(frame).astype(np.float32)
    nfft = 2048
    min_lag = max(2, int(sr / 650.0))
    max_lag = min(int(sr / 65.0), frame)
    freqs: list[float] = []
    weights: list[float] = []
    for k, i in enumerate(starts):
        if rms[k] < threshold:
            continue
        seg = x[i:i + frame] * win
        spec = np.fft.rfft(seg, nfft)
        ac = np.fft.irfft(np.abs(spec) ** 2, nfft)[: max_lag + 2]
        if ac[0] <= 0:
            continue
        ac = ac / ac[0]
        hi = min(max_lag, len(ac) - 2)
        if hi <= min_lag + 2:
            continue
        sub = ac[min_lag:hi + 1]
        peak_idx = int(np.argmax(sub)) + min_lag
        peak_val = float(ac[peak_idx])
        if peak_val < 0.30:
            continue
        # Prefer the first strong peak to avoid octave-down errors.
        for j in range(min_lag + 1, hi):
            if ac[j] >= 0.82 * peak_val and ac[j] >= ac[j - 1] and ac[j] >= ac[j + 1]:
                peak_idx = j
                peak_val = float(ac[j])
                break
        a, b, c = float(ac[peak_idx - 1]), float(ac[peak_idx]), float(ac[peak_idx + 1])
        denom = a - 2 * b + c
        delta = 0.5 * (a - c) / denom if abs(denom) > 1e-9 else 0.0
        lag = peak_idx + max(-0.5, min(0.5, delta))
        f = sr / lag
        if 65.0 <= f <= 650.0:
            freqs.append(float(f))
            weights.append(min(1.0, peak_val))
    return np.array(freqs, dtype=np.float32), np.array(weights, dtype=np.float32)


def suggest_maqamat(path: str | Path, top_k: int = 2) -> list[dict]:
    """Advisory maqam suggestions from estimated vocal F0 contours compared to
    quarter-tone maqam templates (all roots). Conservative confidence; results
    are always reviewed by the editorial team."""
    from .tagging import decode_pcm
    import numpy as np

    try:
        raw = decode_pcm(path, 16000, 1)
    except Exception as exc:
        log.warning("maqam decode failed: %s", exc)
        return []
    x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if len(x) < 16000 * 2:
        return []
    freqs, weights = _f0_track(x)
    if len(freqs) < 60:
        return []
    cents = 1200.0 * np.log2(freqs / 440.0)
    qt = cents / 50.0  # quarter-tone units relative to A
    offs = np.linspace(-0.5, 0.5, 101)
    diffs = (((qt[None, :] - offs[:, None] + 0.5) % 1.0) - 0.5) / 0.09
    tuning_scores = np.sum(weights[None, :] * np.exp(-0.5 * diffs * diffs), axis=1)
    best_off = float(offs[int(np.argmax(tuning_scores))])
    bins = np.round(qt - best_off).astype(int) % 24
    hist = np.bincount(bins, weights=weights, minlength=24)
    kernel = np.array([math.exp(-0.5 * (d / 0.55) ** 2) for d in range(-3, 4)])
    sm = np.zeros(24, dtype=np.float64)
    for d in range(-3, 4):
        sm += hist[(np.arange(24) + d) % 24] * kernel[d + 3]
    norm = float(np.linalg.norm(sm))
    if norm <= 0 or float(sm.max()) <= 0:
        return []
    c = sm / norm
    results: list[tuple[float, str, int]] = []
    for name, scale in MAQAM_TEMPLATES.items():
        for root in range(24):
            vec = np.zeros(24, dtype=np.float64)
            for deg, wt in zip(scale, _MAQAM_DEGREE_WEIGHTS):
                vec[(root + deg) % 24] = wt
            nv = float(np.linalg.norm(vec)) or 1.0
            score = float(np.dot(vec / nv, c)) + 0.05 * float(sm[root] / (sm.max() or 1.0))
            results.append((score, name, root))
    results.sort(key=lambda item: -item[0])
    top_per_name: list[tuple[float, str]] = []
    seen: set[str] = set()
    for score, name, _root in results:
        if name in seen:
            continue
        seen.add(name)
        top_per_name.append((score, name))
    if not top_per_name:
        return []
    best_score = top_per_name[0][0]
    if best_score < 0.64:
        return []
    second_score = top_per_name[1][0] if len(top_per_name) > 1 else best_score
    base = max(0.0, min(1.0, (best_score - 0.60) / 0.24))
    margin = max(0.0, min(1.0, (best_score - second_score) / 0.16))
    quality = max(0.0, min(1.0, 0.58 * base + 0.42 * margin))
    top_conf = round(max(0.22, min(0.93, 0.26 + 0.64 * quality)), 3)
    out: list[dict] = []
    for idx, (score, name) in enumerate(top_per_name[: max(1, top_k)]):
        if idx == 0:
            conf = top_conf
        else:
            ratio = score / max(best_score, 1e-6)
            conf = round(max(0.05, min(top_conf, top_conf * (ratio ** 4))), 3)
            if conf < 0.32:
                continue
        out.append({"name": name, "confidence": conf})
    return out


# ---------------------------------------------------------------------------
# Local speech recognition (faster-whisper models, fully offline)
# ---------------------------------------------------------------------------
_whisper_lock = threading.Lock()
_whisper_models: dict[tuple[str, int, int], Any] = {}
_whisper_failed: set[str] = set()


def _whisper_model_for_mode(mode: str) -> tuple[str, str]:
    quran = (getattr(settings, "whisper_quran_model", "") or "").strip()
    general = (getattr(settings, "whisper_general_model", "") or "").strip()
    q_ok = bool(quran and Path(quran).exists())
    g_ok = bool(general and Path(general).exists())
    if mode == "quran":
        if q_ok:
            return quran, "faster-whisper-quran"
        if g_ok:
            return general, "faster-whisper-general"
        return "", ""
    if g_ok:
        return general, "faster-whisper-general"
    if q_ok:
        return quran, "faster-whisper-quran"
    return "", ""


def _get_whisper_model(mode: str):
    path, engine = _whisper_model_for_mode(mode)
    if not path:
        return None, engine
    threads = int(getattr(settings, "whisper_threads", 4) or 4)
    workers = max(1, int(getattr(settings, "whisper_workers", 1) or 1))
    key = (path, threads, workers)
    with _whisper_lock:
        if key in _whisper_models:
            return _whisper_models[key], engine
        if path in _whisper_failed:
            return None, engine
        try:
            from faster_whisper import WhisperModel

            model = WhisperModel(
                path,
                device="cpu",
                compute_type="int8",
                cpu_threads=threads,
                num_workers=workers,
            )
            _whisper_models[key] = model
            return model, engine
        except Exception as exc:
            log.warning("faster-whisper unavailable (%s): %s", path, exc)
            _whisper_failed.add(path)
            return None, engine


def _split_speech_chunks(samples: "np.ndarray", sr: int = 16000, max_seconds: float = 45.0) -> list[tuple[int, int]]:
    """Split audio into chunks at quiet gaps near the target duration.

    Whisper long-form can occasionally skip quiet/echoey introductory phrases;
    independent silence-bounded chunks keep opening ayahs intact and preserve
    accurate local timestamps. Falls back to fixed windows for continuous audio.
    """
    import numpy as np

    if len(samples) == 0:
        return []
    frame = 320  # 20 ms
    n = len(samples) // frame
    if n < 8:
        return [(0, len(samples))]
    rms = np.sqrt(np.mean(samples[: n * frame].reshape(n, frame) ** 2, axis=1))
    p90 = float(np.percentile(rms, 90))
    if p90 <= 1e-6:
        return [(0, len(samples))]
    voiced = rms > max(0.002, p90 * 0.12)
    intervals: list[tuple[int, int]] = []
    start: int | None = None
    last_end = 0
    for i, v in enumerate(voiced):
        if v:
            if start is None:
                start = i
            last_end = i + 1
        elif start is not None and i - last_end > 18:  # >360ms silence
            intervals.append((start * frame, last_end * frame))
            start = None
    if start is not None:
        intervals.append((start * frame, last_end * frame))
    if not intervals:
        return [(0, len(samples))]
    max_samples = int(max_seconds * sr)
    chunks: list[tuple[int, int]] = []
    chunk_start = 0
    prev_end = 0
    for a, b in intervals:
        if b - chunk_start > max_samples and a - chunk_start > int(5 * sr):
            split = int((prev_end + a) / 2) if prev_end > chunk_start else a
            if split > chunk_start + int(2 * sr):
                chunks.append((chunk_start, split))
                chunk_start = split
        prev_end = b
    if chunk_start < len(samples):
        chunks.append((chunk_start, len(samples)))
    out: list[tuple[int, int]] = []
    for a, b in chunks:
        if b - a > int(max_samples * 1.4):
            cur = a
            while b - cur > int(max_samples * 1.4):
                out.append((cur, cur + max_samples))
                cur += max_samples
            if b > cur:
                out.append((cur, b))
        else:
            out.append((a, b))
    return [(a, b) for a, b in out if b - a > int(0.25 * sr)]


def _transcribe_whisper(path: str | Path, timeout: int, mode: str, word_timestamps: bool = True) -> dict | None:
    model, engine = _get_whisper_model(mode)
    if model is None:
        return None
    try:
        from .tagging import decode_pcm
        import numpy as np

        raw = decode_pcm(str(path), 16000, 1)
        samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
        if len(samples) < 1600:
            return {"available": True, "engine": engine, "text": "", "words": [], "segments": []}
        # Pass the whole recording to Whisper for recordings up to 10 minutes
        # (internal 30s windows stay context-aware); only split very long audio.
        chunks = [(0, len(samples))] if len(samples) <= 16000 * 600 else _split_speech_chunks(samples, max_seconds=180.0)
        words: list[dict] = []
        segments: list[dict] = []
        text_parts: list[str] = []
        beam = int(getattr(settings, "whisper_beam_size", 3) or 3)
        with whisper_slot():
            for a, b in chunks:
                clip = samples[a:b]
                off_ms = int(round(a * 1000.0 / 16000.0))
                seg_iter, _info = model.transcribe(
                    clip,
                    language="ar",
                    beam_size=beam,
                    word_timestamps=word_timestamps,
                    vad_filter=False,
                    condition_on_previous_text=False,
                )
                for seg in seg_iter:
                    text = str(getattr(seg, "text", "") or "").strip()
                    if not text:
                        continue
                    st = off_ms + max(0, int(round(float(getattr(seg, "start", 0.0)) * 1000.0)))
                    en = off_ms + max(0, int(round(float(getattr(seg, "end", 0.0)) * 1000.0)))
                    if en <= st:
                        en = st + 200
                    try:
                        logprob = float(getattr(seg, "avg_logprob", -1.0))
                    except (TypeError, ValueError):
                        logprob = -1.0
                    try:
                        nsp = float(getattr(seg, "no_speech_prob", 0.0))
                    except (TypeError, ValueError):
                        nsp = 0.0
                    if logprob < -1.6 and nsp > 0.8:
                        continue
                    seg_words: list[dict] = []
                    if word_timestamps:
                        for w in getattr(seg, "words", None) or []:
                            wt = str(getattr(w, "word", "") or "").strip()
                            if not wt:
                                continue
                            ws = off_ms + max(0, int(round(float(getattr(w, "start", 0.0)) * 1000.0)))
                            we = off_ms + max(0, int(round(float(getattr(w, "end", 0.0)) * 1000.0)))
                            if we <= ws:
                                we = ws + 120
                            try:
                                prob = float(getattr(w, "probability", 0.0) or 0.0)
                            except (TypeError, ValueError):
                                prob = 0.0
                            if we - ws < 35 and prob < 0.45:
                                continue
                            item = {"word": wt, "start_ms": int(ws), "end_ms": int(we), "conf": round(max(0.0, min(1.0, prob)), 3)}
                            seg_words.append(item)
                            words.append(item)
                        if not seg_words:
                            continue
                    conf = round(max(0.05, min(0.99, math.exp(max(-3.0, logprob)))), 3)
                    segments.append({"start_ms": int(st), "end_ms": int(en), "text": text, "confidence": conf, "words": seg_words})
                    text_parts.append(text)
        words.sort(key=lambda w: w["start_ms"])
        return {
            "available": True,
            "engine": engine,
            "text": " ".join(text_parts).strip(),
            "words": words,
            "segments": segments,
        }
    except Exception as exc:
        log.warning("whisper transcription failed: %s", exc)
        return None


# Legacy Vosk fallback (optional; not shipped in the Docker image)
_vosk_lock = threading.Lock()
_vosk_model = None
_vosk_unavailable = False


def vosk_available() -> bool:
    model_path = settings.vosk_model_path
    return bool(model_path and Path(model_path).exists())


def _get_vosk_model():
    global _vosk_model, _vosk_unavailable
    if _vosk_model is not None or _vosk_unavailable:
        return _vosk_model
    with _vosk_lock:
        if _vosk_model is not None or _vosk_unavailable:
            return _vosk_model
        try:
            import vosk
            if not vosk_available():
                _vosk_unavailable = True
                return None
            vosk.SetLogLevel(-1)
            _vosk_model = vosk.Model(settings.vosk_model_path)
        except Exception as exc:
            log.warning("Vosk model unavailable: %s", exc)
            _vosk_unavailable = True
            _vosk_model = None
        return _vosk_model


def _transcribe_vosk(path: str | Path, timeout: int = 300) -> dict:
    model = _get_vosk_model()
    if model is None:
        return {"available": False, "reason": "speech_model_not_installed", "text": "", "words": [], "segments": []}
    import vosk

    tmpdir = tempfile.mkdtemp(prefix="tb_asr_")
    wav_path = os.path.join(tmpdir, "audio.wav")
    try:
        conv = run([
            settings.ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(path),
            "-map", "0:a:0", "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav_path,
        ], timeout=timeout)
        if conv.returncode != 0 or not os.path.exists(wav_path):
            return {"available": False, "reason": "decode_failed", "text": "", "words": [], "segments": []}
        wf = wave.open(wav_path, "rb")
        rec = vosk.KaldiRecognizer(model, wf.getframerate())
        rec.SetWords(True)
        words: list[dict] = []
        text_parts: list[str] = []
        with _vosk_lock:
            while True:
                data = wf.readframes(8000)
                if not data:
                    break
                if rec.AcceptWaveform(data):
                    res = json.loads(rec.Result() or "{}")
                    text_parts.append(res.get("text", ""))
                    for w in res.get("result", []) or []:
                        if str(w.get("word", "")).strip():
                            words.append({
                                "word": str(w["word"]).strip(),
                                "start_ms": int(round(float(w.get("start", 0)) * 1000)),
                                "end_ms": int(round(float(w.get("end", 0)) * 1000)),
                                "conf": float(w.get("conf", 0.0)),
                            })
            res = json.loads(rec.FinalResult() or "{}")
            text_parts.append(res.get("text", ""))
            for w in res.get("result", []) or []:
                if str(w.get("word", "")).strip():
                    words.append({
                        "word": str(w["word"]).strip(),
                        "start_ms": int(round(float(w.get("start", 0)) * 1000)),
                        "end_ms": int(round(float(w.get("end", 0)) * 1000)),
                        "conf": float(w.get("conf", 0.0)),
                    })
        wf.close()
        words.sort(key=lambda w: w["start_ms"])
        segments: list[dict] = []
        current: list[dict] = []
        for w in words:
            if current and (w["start_ms"] - current[-1]["end_ms"] > 850 or len(current) >= 9):
                segments.append(_segment_from_words(current))
                current = []
            current.append(w)
        if current:
            segments.append(_segment_from_words(current))
        segments = [s for s in segments if s["text"].strip()]
        return {"available": True, "engine": "vosk", "text": " ".join(p for p in text_parts if p).strip(), "words": words, "segments": segments}
    except Exception as exc:
        log.warning("transcription failed: %s", exc)
        return {"available": False, "reason": "transcription_failed", "text": "", "words": [], "segments": []}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


def transcribe_audio(path: str | Path, timeout: int = 300, mode: str = "general", *, word_timestamps: bool = True) -> dict:
    """Offline Arabic transcription with optional word timings.

    Uses faster-whisper (Tarteel Quran fine-tuned model for Quran recitations,
    multilingual base model for other content) and falls back to Vosk only if
    configured. Returns empty lists with available=False when no model works."""
    res = _transcribe_whisper(path, timeout, mode, word_timestamps=word_timestamps)
    if res is not None:
        return res
    return _transcribe_vosk(path, timeout)


def _segment_from_words(ws: list[dict]) -> dict:
    text = " ".join(w["word"] for w in ws).strip()
    conf = sum(w.get("conf", 0.0) for w in ws) / max(1, len(ws))
    return {
        "start_ms": int(ws[0]["start_ms"]),
        "end_ms": int(max(ws[-1]["end_ms"], ws[0]["start_ms"] + 250)),
        "text": text,
        "confidence": round(max(0.0, min(1.0, conf)), 3),
    }


# ---------------------------------------------------------------------------
# Quran reference suggestion from arbitrary transcript/hint text
# ---------------------------------------------------------------------------
def suggest_quran_refs(text: str, ayah_rows: list[dict]) -> list[dict]:
    """Advisory Quran surah/ayah suggestions via the normalized Quran matcher.

    ``ayah_rows`` = [{surah, ayah, text_simple/text_uthmani, ayah_count, name_ar}]."""
    from .quran_match import suggest_quran_refs as _suggest

    try:
        matches = _suggest(text or "", ayah_rows, top_k=2)
        return [
            {"surah": int(m["surah"]), "ayahs": [int(a) for a in m.get("ayahs") or []], "confidence": float(m.get("confidence") or 0.0)}
            for m in matches
            if m.get("surah") and m.get("ayahs")
        ]
    except Exception as exc:
        log.warning("quran suggestion failed: %s", exc)
        return []
