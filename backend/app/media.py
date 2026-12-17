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
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
import numpy as np
from PIL import Image, UnidentifiedImageError

from .config import settings
from .tagging import engine_from_format_name, extension_for_engine, mime_for_engine, resolve_engine

log = logging.getLogger("tahbeer.media")

ALLOWED_ARTWORK_MIME = {"image/jpeg": "jpg", "image/png": "png"}
MAX_AUDIO_SECONDS = 6 * 3600.0


def run(cmd: list[str], timeout: int = 180, cwd: str | None = None) -> subprocess.CompletedProcess:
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


def canonical_engine_from_format(format_name: str) -> str | None:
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
    engine = canonical_engine_from_format(fmt.get("format_name", ""))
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
            items: list[dict] = []
            for key in list(tags.keys())[:120]:
                val = tags.get(key)
                if isinstance(val, list):
                    text = " / ".join(str(v) for v in val[:8])
                else:
                    text = str(val)
                text = text[:400]
                items.append({"key": str(key)[:80], "value": text})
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
    for name, bitrate, _bandwidth in variants:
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
    "صبا": [0, 2, 3, 6, 7, 9, 10],      # D Eb F#(G) A Bb C centered on D
    "نهاوند": [0, 2, 4, 5, 7, 9, 10],   # D E F G A Bb C
    "عجم": [0, 2, 4, 5, 7, 9, 11],      # Bb C D Eb F G A
    "بيات": [0, 1, 3, 5, 7, 8, 10],     # D E-half-flat F G A Bb C
    "سيكا": [0, 1, 4, 5, 7, 8, 10],     # E F G# A B C D
    "حجاز": [0, 2, 4, 5, 7, 8, 10],     # D Eb F# G A Bb C
    "رست": [0, 2, 5, 7, 9, 11, 0],      # C D E-half-flat F G A Bb
    "كرد": [0, 1, 3, 5, 7, 8, 10],      # D Eb F G A Bb C
}


def suggest_maqamat(path: str | Path, top_k: int = 2) -> list[dict]:
    """Harmonic pitch-class template scoring. Advisory suggestion only — every
    result is reviewed by a human expert before publication."""
    from .tagging import decode_pcm

    raw = decode_pcm(path, 8000, 1)
    x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if len(x) < 2048:
        return []
    # Limit analysis to the first ~90 seconds to bound CPU.
    x = x[: 8000 * 90]
    frame, hop = 4096, 4096
    freqs = np.fft.rfftfreq(frame, 1.0 / 8000.0)
    window = np.hanning(frame)
    chroma = np.zeros(12, dtype=np.float64)
    for start in range(0, len(x) - frame + 1, hop):
        spec = np.abs(np.fft.rfft(x[start:start + frame] * window))
        for f, mag in zip(freqs[1:], spec[1:]):
            if f < 65 or f > 1200:
                continue
            midi = int(round(69 + 12 * math.log2(f / 440.0)))
            chroma[midi % 12] += float(mag) ** 2
    if chroma.sum() <= 0:
        return []
    chroma = chroma / chroma.max()
    root_cycle = [2, 0, 4, 5, 7, 9, 10, 0, 1, 3, 5, 7]  # tonic candidates for each template (D, D, Bb, D, E, D, C, D)
    results: list[tuple[float, str]] = []
    for index, (name, template) in enumerate(MAQAM_TEMPLATES.items()):
        tonic = root_cycle[index] if index < len(root_cycle) else 0
        vec = np.zeros(12, dtype=np.float64)
        for i, deg in enumerate(template):
            pc = (tonic + deg) % 12
            vec[pc] = max(vec[pc], 1.25 if i == 0 else (1.05 if i == 4 else 0.9))
        vec /= np.linalg.norm(vec) or 1.0
        c = chroma / (np.linalg.norm(chroma) or 1.0)
        score = float(np.dot(vec, c))
        # Slight preference for emphasis on the tonic pitch class.
        score += 0.08 * float(chroma[tonic])
        results.append((score, name))
    results.sort(reverse=True)
    best = results[0][0] or 1.0
    out = []
    for score, name in results[:top_k]:
        out.append({"name": name, "confidence": round(max(0.0, min(0.99, 0.45 + 0.5 * (score / best - 0.85))), 3)})
    return out


# ---------------------------------------------------------------------------
# Local speech recognition (Vosk, Apache-2.0; fully offline)
# ---------------------------------------------------------------------------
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


def transcribe_audio(path: str | Path, timeout: int = 300) -> dict:
    """Offline Arabic transcription with word timings using Vosk when installed.
    Returns empty word/segment lists with available=False if the model is absent."""
    model = _get_vosk_model()
    if model is None:
        return {"available": False, "reason": "vosk_model_not_installed", "text": "", "words": [], "segments": []}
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
        return {"available": True, "text": " ".join(p for p in text_parts if p).strip(), "words": words, "segments": segments}
    except Exception as exc:
        log.warning("transcription failed: %s", exc)
        return {"available": False, "reason": "transcription_failed", "text": "", "words": [], "segments": []}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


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
def _words_for_matching(text: str) -> list[str]:
    from .utils import normalize_arabic
    import re

    text = normalize_arabic(text or "")
    text = re.sub(r"[^\w\u0600-\u06FF]+", " ", text)
    toks = [t for t in text.split() if len(t) >= 2 or t.isdigit()]
    return toks


def suggest_quran_refs(text: str, ayah_rows: list[dict]) -> list[dict]:
    """Advisory Quran surah/ayah suggestions by token overlap against canonical
    Uthmani text. ``ayah_rows`` = [{surah, ayah, text_simple, ayah_count, name_ar}]."""
    qtokens = set(_words_for_matching(text))
    if len(qtokens) < 3:
        return []
    by_surah: dict[int, list[dict]] = {}
    for row in ayah_rows:
        by_surah.setdefault(int(row["surah"]), []).append(row)
    scored: list[tuple[float, int, list[int]]] = []
    for surah, rows in by_surah.items():
        hits: list[tuple[float, int]] = []
        for row in rows:
            atoks = set(_words_for_matching(row["text_simple"]))
            if not atoks:
                continue
            overlap = len(atoks & qtokens) / len(atoks)
            if overlap >= 0.34:
                hits.append((overlap, int(row["ayah"])))
        if not hits:
            continue
        hits.sort(key=lambda h: (-h[0], h[1]))
        top = hits[:8]
        ayahs = sorted(a for _s, a in top)
        # compact into a single contiguous-ish set; keep hit ayahs only
        avg = sum(s for s, _a in top) / len(top)
        coverage = len(rows) and len(ayahs) / len(rows)
        confidence = min(0.96, 0.35 + 0.5 * avg + 0.15 * min(1.0, coverage))
        scored.append((confidence, surah, ayahs))
    scored.sort(reverse=True)
    out = []
    for confidence, surah, ayahs in scored[:2]:
        out.append({"surah": surah, "ayahs": ayahs, "confidence": round(confidence, 3)})
    return out
