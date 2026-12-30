"""Tahbeer container metadata engine, provenance envelope, signing and verification.

Embedded metadata fields are written to the exact container-native tag locations defined
in DESIGN.md. Private per-download metadata, the provenance envelope, the trailing
provenance record and content/acoustic fingerprints are handled here as well.

Supported containers: MP3, WAV, raw AAC/ADTS (ID3v2.4), FLAC, OGG Vorbis,
M4A and MP4 (iTunes atoms).
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import unicodedata
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from mutagen.aac import AAC as MutagenAAC  # noqa: F401  (documents supported raw AAC)
from mutagen.flac import FLAC, Picture
from mutagen.id3 import (
    APIC,
    COMM,
    ID3,
    POPM,
    PRIV,
    SYLT,
    TALB,
    TCOM,
    TCON,
    TCOP,
    TDRC,
    TEXT,
    TIT2,
    TIT3,
    TPE1,
    TPE2,
    TPE3,
    TPOS,
    TPUB,
    TRCK,
    TCMP,
    TXXX,
)
from mutagen.mp3 import MP3
from mutagen.mp4 import MP4, MP4Cover, MP4FreeForm
from mutagen.oggvorbis import OggVorbis
from mutagen.wave import WAVE
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from .config import settings
from .locks import ffmpeg_slot
from .utils import half_up_ms, is_valid_email

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
MAGIC = "TAHBEER-PROVENANCE"
ENVELOPE_VERSION = 1
SIGN_ALGORITHM = "Ed25519"
PAYLOAD_HEADER = "TAHBEER-EMBEDDED-PAYLOAD-V1"
# Legacy v1 payload header kept only to verify files signed before the 2026-12 wording update.
_LEGACY_PAYLOAD_HEADER = base64.b64decode("VEFIQkVFUi1DQU5PTklDQUwtUEFZTE9BRC1WMQ==").decode("ascii")
TRAILER_MAGIC = b"TBPR1"
TRAILER_FOOTER_LEN = 9
PRIV_OWNER = "com.tahbeer.provenance"
FREEFORM_PREFIX = "----:com.tahbeer.metadata:"
FLAC_APP_ID = b"THBR"
MP4_PROVENANCE_UUID = uuid.uuid5(uuid.NAMESPACE_URL, "https://tahbeer.ghawadi.com/provenance").bytes
WAV_CHUNK_ID = b"tahb"
WAV_CHUNK_MAGIC = b"tahbeer\x00"
COPYRIGHT_VALUE = "Tahbeer"
SUPPORTED_EXTENSIONS = {"mp3", "m4a", "flac", "wav", "ogg", "aac", "mp4"}

MIME_BY_EXT = {
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "wav": "audio/wav",
    "aac": "audio/aac",
}


def nfc(value: Any) -> str:
    return unicodedata.normalize("NFC", "" if value is None else str(value))


# ---------------------------------------------------------------------------
# Signing key management
# ---------------------------------------------------------------------------
def _load_or_create_private_key() -> Ed25519PrivateKey:
    pem = settings.signing_key_env.strip()
    if pem:
        return serialization.load_pem_private_key(pem.encode("utf-8"), password=None)
    key_file = settings.keys_dir / "signing_key.pem"
    if key_file.exists():
        return serialization.load_pem_private_key(key_file.read_bytes(), password=None)
    settings.keys_dir.mkdir(parents=True, exist_ok=True)
    key = Ed25519PrivateKey.generate()
    data = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    key_file.write_bytes(data)
    try:
        os.chmod(key_file, 0o600)
    except OSError:
        pass
    return key


_signing_key_cache: Ed25519PrivateKey | None = None
_public_key_cache: Ed25519PublicKey | None = None
_key_id_cache: str | None = None
_key_cache_lock = threading.RLock()


def signing_key() -> Ed25519PrivateKey:
    global _signing_key_cache
    if _signing_key_cache is None:
        with _key_cache_lock:
            if _signing_key_cache is None:
                _signing_key_cache = _load_or_create_private_key()
    return _signing_key_cache


def public_key() -> Ed25519PublicKey:
    global _public_key_cache
    if _public_key_cache is None:
        with _key_cache_lock:
            if _public_key_cache is None:
                _public_key_cache = signing_key().public_key()
    return _public_key_cache


def public_key_bytes() -> bytes:
    return public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def key_id() -> str:
    global _key_id_cache
    if _key_id_cache is None:
        with _key_cache_lock:
            if _key_id_cache is None:
                _key_id_cache = "ed25519-" + hashlib.sha256(public_key_bytes()).hexdigest()[:16]
    return _key_id_cache


def public_key_info() -> dict:
    raw = public_key_bytes()
    return {
        "algorithm": SIGN_ALGORITHM,
        "key_id": key_id(),
        "public_key_base64": base64.b64encode(raw).decode("ascii"),
        "public_key_hex": raw.hex(),
        "fingerprint": "SHA256:" + base64.b64encode(hashlib.sha256(raw).digest()).decode("ascii").rstrip("="),
        "envelope_magic": MAGIC,
        "envelope_version": ENVELOPE_VERSION,
    }


# ---------------------------------------------------------------------------
# Signed payload serialisation
# ---------------------------------------------------------------------------
def _norm_scalar(value: Any) -> str:
    if value is None:
        return ""
    return nfc(value).replace("\r", " ").replace("\n", " ")


def _norm_list(values: Any) -> str:
    if not values:
        return ""
    if isinstance(values, str):
        values = [values]
    return "\x1f".join(_norm_scalar(v) for v in values if _norm_scalar(v))


def serialize_lyrics(entries: list[dict] | None) -> str:
    """Deterministic `startMilliseconds:text` serialization, half-up ms rounding."""
    if not entries:
        return ""
    parts: list[str] = []
    for entry in entries:
        ms = half_up_ms(float(entry.get("start_ms", 0)))
        parts.append(f"{ms}:{_norm_scalar(entry.get('text', ''))}")
    return "\x1e".join(parts)


def signed_payload(fields: dict, *, header: str = PAYLOAD_HEADER) -> bytes:
    """Build the signed payload in the fixed field order.

    Array fields join with U+001F; synchronized lyric entries join with U+001E.
    Missing/null values normalise to the empty string. Only signed fields appear.
    """
    lyrics = fields.get("synced_lyrics") or []
    lines = [
        header,
        "title=" + _norm_scalar(fields.get("title")),
        "performers=" + _norm_list(fields.get("performers")),
        "place=" + _norm_scalar(fields.get("place")),
        "location_category=" + _norm_scalar(fields.get("location_category")),
        "maqamat=" + _norm_list(fields.get("maqamat")),
        "lyricists=" + _norm_list(fields.get("lyricists")),
        "subtitle=" + _norm_scalar(fields.get("subtitle")),
        "riwaya_conductor=" + _norm_scalar(fields.get("riwaya_conductor")),
        "genre=" + _norm_scalar(fields.get("genre")),
        "recording_date=" + _norm_scalar(fields.get("recording_date")),
        "synced_lyrics=" + serialize_lyrics(lyrics),
        "track_number=" + str(int(fields.get("track_number") or 1)),
        "disc_number=" + str(int(fields.get("disc_number") or 1)),
        "compilation=" + ("1" if fields.get("compilation") else ""),
        "artwork=" + _norm_scalar(fields.get("artwork_sha256")),
        "publisher=" + _norm_scalar(fields.get("publisher")),
        "content_fingerprint=" + _norm_scalar(fields.get("content_fingerprint")),
    ]
    return "\n".join(lines).encode("utf-8")


def signed_payload_digest(fields: dict) -> str:
    return hashlib.sha256(signed_payload(fields)).hexdigest()


def _envelope_json(envelope: dict) -> str:
    return json.dumps(envelope, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def build_envelope(fields: dict) -> dict:
    payload = signed_payload(fields)
    digest = hashlib.sha256(payload).hexdigest()
    signature = signing_key().sign(payload)
    return {
        "magic": MAGIC,
        "envelope_version": ENVELOPE_VERSION,
        "key_id": key_id(),
        "algorithm": SIGN_ALGORITHM,
        "payload_digest": digest,
        "signature": base64.b64encode(signature).decode("ascii"),
        "track_id": nfc(fields.get("track_id") or ""),
        "track_version": int(fields.get("track_number") or 1),
        "content_fingerprint": nfc(fields.get("content_fingerprint") or ""),
    }


def parse_envelope(raw: bytes | str | None) -> dict | None:
    if raw is None:
        return None
    if isinstance(raw, bytes):
        try:
            raw = raw.decode("utf-8")
        except UnicodeDecodeError:
            return None
    try:
        obj = json.loads(raw)
    except (ValueError, TypeError):
        return None
    return obj if isinstance(obj, dict) else None


def envelope_structural_error(env: dict | None) -> str | None:
    if env is None:
        return "invalid_envelope"
    if env.get("magic") != MAGIC:
        return "invalid_envelope"
    required = ("envelope_version", "key_id", "algorithm", "payload_digest", "signature", "track_version", "content_fingerprint")
    if any(k not in env for k in required):
        return "invalid_envelope"
    if env.get("envelope_version") != ENVELOPE_VERSION:
        return "unsupported_envelope_version"
    if env.get("algorithm") != SIGN_ALGORITHM:
        return "unsupported_algorithm"
    if env.get("key_id") != key_id():
        return "unknown_key"
    return None


def verify_envelope_signature(env: dict, fields: dict) -> str | None:
    """Return None if signature + payload digest validate, else a reason code.

    Files signed before the 2026-12 wording update carry the legacy v1 payload
    header; their payload digest is matched against that header and verified
    with the same public key. Newly signed files always use PAYLOAD_HEADER.
    """
    err = envelope_structural_error(env)
    if err:
        return err
    try:
        payload = signed_payload(fields)
    except Exception:
        return "invalid_embedded_fields"
    digest = hashlib.sha256(payload).hexdigest()
    if env.get("payload_digest") != digest:
        try:
            legacy_payload = signed_payload(fields, header=_LEGACY_PAYLOAD_HEADER)
        except Exception:
            return "invalid_embedded_fields"
        if env.get("payload_digest") == hashlib.sha256(legacy_payload).hexdigest():
            payload = legacy_payload
        else:
            return "altered_embedded_field"
    try:
        sig = base64.b64decode(env.get("signature", ""), validate=True)
        public_key().verify(sig, payload)
    except (InvalidSignature, ValueError, TypeError):
        return "invalid_signature"
    return None


# ---------------------------------------------------------------------------
# Trailing provenance record
# ---------------------------------------------------------------------------
def make_trailer(envelope: dict) -> bytes:
    raw = _envelope_json(envelope).encode("utf-8")
    return raw + struct.pack(">I", len(raw)) + TRAILER_MAGIC


def split_trailer(data: bytes) -> tuple[bytes, bytes | None]:
    """Return (content_without_trailer, trailer_envelope_json_bytes | None)."""
    if len(data) < TRAILER_FOOTER_LEN or not data.endswith(TRAILER_MAGIC):
        return data, None
    length = struct.unpack(">I", data[-TRAILER_FOOTER_LEN:-5])[0]
    if length <= 2 or length > 2 * 1024 * 1024 or len(data) < TRAILER_FOOTER_LEN + length:
        return data, None
    raw = data[-(TRAILER_FOOTER_LEN + length):-TRAILER_FOOTER_LEN]
    try:
        obj = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return data, None
    if not isinstance(obj, dict) or obj.get("magic") != MAGIC:
        return data, None
    return data[:-(TRAILER_FOOTER_LEN + length)], raw


def read_file_split(path: str | Path) -> tuple[bytes, bytes | None]:
    data = Path(path).read_bytes()
    return split_trailer(data)


# ---------------------------------------------------------------------------
# Container-level helpers
# ---------------------------------------------------------------------------
def _u32be(data: bytes, offset: int) -> int:
    return struct.unpack(">I", data[offset:offset + 4])[0]


# --- WAV chunk (`tahb`, magic "tahbeer\0") with iXML fallback ----------------
def _wav_parse_chunks(data: bytes) -> list[tuple[bytes, bytes]]:
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        return []
    pos = 12
    out: list[tuple[bytes, bytes]] = []
    while pos + 8 <= len(data):
        cid = data[pos:pos + 4]
        size = struct.unpack("<I", data[pos + 4:pos + 8])[0]
        if pos + 8 + size > len(data):
            break
        out.append((cid, data[pos + 8:pos + 8 + size]))
        pos += 8 + size + (size & 1)
    return out


def _wav_is_ours(cid: bytes, payload: bytes) -> bool:
    if cid == WAV_CHUNK_ID and payload.startswith(WAV_CHUNK_MAGIC):
        return True
    if cid == b"iXML" and b"<TAHBEER_PROVENANCE>" in payload:
        return True
    return False


def _wav_rebuild(data: bytes, chunks: list[tuple[bytes, bytes]]) -> bytes:
    body = bytearray()
    for cid, payload in chunks:
        body += cid + struct.pack("<I", len(payload)) + payload
        if len(payload) & 1:
            body += b"\x00"
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WAVE" + bytes(body)


def _wav_strip_extra(data: bytes) -> bytes:
    chunks = _wav_parse_chunks(data)
    if not chunks:
        return data
    if not any(_wav_is_ours(cid, p) for cid, p in chunks):
        return data
    return _wav_rebuild(data, [(cid, p) for cid, p in chunks if not _wav_is_ours(cid, p)])


def _wav_add_provenance(data: bytes, env_json: str) -> bytes:
    data = _wav_strip_extra(data)
    payload = WAV_CHUNK_MAGIC + env_json.encode("utf-8")
    chunk = WAV_CHUNK_ID + struct.pack("<I", len(payload)) + payload + (b"\x00" if len(payload) & 1 else b"")
    out = bytearray(data)
    # Update RIFF size to include the new trailing chunk.
    riff_size = struct.unpack("<I", out[4:8])[0]
    new_size = riff_size + len(chunk)
    out[4:8] = struct.pack("<I", new_size)
    out += chunk
    return bytes(out)


def _wav_read_provenance(data: bytes) -> bytes | None:
    for cid, payload in _wav_parse_chunks(data):
        if cid == WAV_CHUNK_ID and payload.startswith(WAV_CHUNK_MAGIC):
            return payload[len(WAV_CHUNK_MAGIC):]
    for cid, payload in _wav_parse_chunks(data):
        if cid == b"iXML" and b"<TAHBEER_PROVENANCE>" in payload:
            m = re.search(rb"<TAHBEER_PROVENANCE>(.*?)</TAHBEER_PROVENANCE>", payload, re.S)
            if m:
                raw = m.group(1).strip()
                try:
                    return base64.b64decode(raw)
                except Exception:
                    return raw
    return None


# --- FLAC APPLICATION metadata block (registered app id `THBR`) -------------
def _flac_blocks(data: bytes) -> tuple[list[tuple[int, bytes]], int]:
    """Return ([(block_type, payload)], audio_offset)."""
    if data[:4] != b"fLaC":
        raise ValueError("not a FLAC stream")
    pos = 4
    blocks: list[tuple[int, bytes]] = []
    while True:
        if pos + 4 > len(data):
            raise ValueError("truncated FLAC metadata")
        header = data[pos]
        last = bool(header & 0x80)
        btype = header & 0x7F
        length = int.from_bytes(data[pos + 1:pos + 4], "big")
        payload = data[pos + 4:pos + 4 + length]
        blocks.append((btype, payload))
        pos += 4 + length
        if last:
            break
    return blocks, pos


def _flac_build(blocks: list[tuple[int, bytes]], audio: bytes) -> bytes:
    out = bytearray(b"fLaC")
    for i, (btype, payload) in enumerate(blocks):
        header = (0x80 if i == len(blocks) - 1 else 0) | (btype & 0x7F)
        out.append(header)
        out += len(payload).to_bytes(3, "big")
        out += payload
    out += audio
    return bytes(out)


def _flac_strip_app(data: bytes) -> bytes:
    blocks, audio_off = _flac_blocks(data)
    kept = [(t, p) for (t, p) in blocks if not (t == 2 and p[:4] == FLAC_APP_ID)]
    if len(kept) == len(blocks):
        return data
    return _flac_build(kept, data[audio_off:])


def _flac_add_app(data: bytes, env_json: str) -> bytes:
    data = _flac_strip_app(data)
    blocks, audio_off = _flac_blocks(data)
    payload = FLAC_APP_ID + env_json.encode("utf-8")
    blocks.append((2, payload))
    return _flac_build(blocks, data[audio_off:])


def _flac_read_app(data: bytes) -> bytes | None:
    try:
        blocks, _ = _flac_blocks(data)
    except ValueError:
        return None
    for btype, payload in blocks:
        if btype == 2 and payload[:4] == FLAC_APP_ID:
            return payload[4:]
    return None


# --- MP4 top-level uuid box --------------------------------------------------
def _mp4_boxes(data: bytes) -> list[tuple[bytes, bytes, int, int]]:
    """Parse top-level boxes up to trailing non-box data.

    Returns [(type, raw_box_bytes, start, end)].
    """
    boxes: list[tuple[bytes, bytes, int, int]] = []
    pos = 0
    n = len(data)
    while pos + 8 <= n:
        size = struct.unpack(">I", data[pos:pos + 4])[0]
        btype = data[pos + 4:pos + 8]
        header = 8
        if size == 1:
            if pos + 16 > n:
                break
            size = struct.unpack(">Q", data[pos + 8:pos + 16])[0]
            header = 16
        elif size == 0:
            size = n - pos
        if size < header or pos + size > n:
            break
        # Basic sanity: printable ASCII box types.
        if not all(32 <= c <= 126 for c in btype):
            break
        boxes.append((btype, data[pos:pos + size], pos, pos + size))
        pos += size
    return boxes


def _mp4_is_our_uuid(btype: bytes, raw: bytes) -> bool:
    return btype == b"uuid" and len(raw) >= 8 + 16 + len(b"TAHBEER-PROVENANCE\x00") and raw[8:24] == MP4_PROVENANCE_UUID and raw[24:].startswith(b"TAHBEER-PROVENANCE\x00")


def _mp4_strip_uuid(data: bytes) -> bytes:
    boxes = _mp4_boxes(data)
    ours = [b for b in boxes if _mp4_is_our_uuid(b[0], b[1])]
    if not ours:
        return data
    out = bytearray()
    # Rebuild top-level boxes while preserving any trailing bytes the parser skipped.
    last_end = 0
    for btype, raw, _start, end in boxes:
        if not _mp4_is_our_uuid(btype, raw):
            out += raw
        last_end = end
    out += data[last_end:]
    return bytes(out)


def _mp4_add_uuid(data: bytes, env_json: str) -> bytes:
    data = _mp4_strip_uuid(data)
    payload = b"TAHBEER-PROVENANCE\x00" + env_json.encode("utf-8")
    body = MP4_PROVENANCE_UUID + payload
    box = struct.pack(">I", 8 + len(body)) + b"uuid" + body
    return data + box


def _mp4_read_uuid(data: bytes) -> bytes | None:
    for btype, raw, _s, _e in _mp4_boxes(data):
        if _mp4_is_our_uuid(btype, raw):
            return raw[24 + len(b"TAHBEER-PROVENANCE\x00"):]
    return None


# --- Raw AAC with leading ID3v2 tag -----------------------------------------
def _aac_split_id3(data: bytes) -> tuple[bytes, bytes | None]:
    if len(data) < 10 or data[:3] != b"ID3":
        return data, None
    flags = data[5]
    syncsafe = data[6:10]
    size = ((syncsafe[0] & 0x7F) << 21) | ((syncsafe[1] & 0x7F) << 14) | ((syncsafe[2] & 0x7F) << 7) | (syncsafe[3] & 0x7F)
    total = 10 + size + (10 if flags & 0x10 else 0)
    if total > len(data):
        return data, None
    return data[total:], data[:total]


# ---------------------------------------------------------------------------
# Format detection
# ---------------------------------------------------------------------------
def engine_from_format_name(format_name: str | None, filename: str = "") -> str:
    fmt = (format_name or "").lower()
    ext = Path(filename).suffix.lower().lstrip(".")
    if "flac" in fmt:
        return "flac"
    if "ogg" in fmt or "vorbis" in fmt:
        return "ogg"
    if "wav" in fmt or "wave" in fmt:
        return "wav"
    if "mp3" in fmt or "mp3" in ext:
        return "mp3"
    if "aac" in fmt or "adts" in fmt:
        return "aac"
    if any(x in fmt for x in ("mp4", "m4a", "mov", "isom")) or ext in ("m4a", "mp4"):
        return "mp4"
    # Fall back to magic bytes.
    return engine_from_magic(filename) or ("mp3" if ext == "mp3" else "mp4")


def engine_from_magic(path_or_bytes: str | Path | bytes) -> str | None:
    if isinstance(path_or_bytes, (str, Path)):
        try:
            with open(path_or_bytes, "rb") as fh:
                head = fh.read(64)
        except OSError:
            return None
    else:
        head = path_or_bytes[:64]
    if head[:4] == b"fLaC":
        return "flac"
    if head[:4] == b"OggS":
        return "ogg"
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "wav"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "mp4"
    if head[:3] == b"ID3":
        # ID3v2 may prefix MP3, WAV? raw AAC or WAV-without-RIFF (not valid). Sniff
        # after the tag: ADTS sync (FFF?) vs MPEG audio sync (FFEx/FFFx).
        if len(head) >= 12:
            # Prefer extension-less ADTS detection from bytes following a minimal read.
            pass
        return "id3"
    if len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xF0) == 0xF0:
        # ADTS: layer bits are 00; MPEG audio layer bits are non-zero.
        if (head[1] & 0x06) == 0:
            return "aac"
        return "mp3"
    if len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0:
        return "mp3"
    return None


def resolve_engine(path: str | Path, format_name: str | None = None, filename: str = "") -> str:
    if format_name:
        e = engine_from_format_name(format_name, filename or str(path))
        if e:
            return e
    magic = engine_from_magic(path)
    if magic == "id3":
        ext = Path(filename or str(path)).suffix.lower().lstrip(".")
        if ext in ("aac", "adts"):
            return "aac"
        # Look after the ID3 tag for ADTS vs MPEG audio sync.
        try:
            data = Path(path).read_bytes()[:65536]
            audio, _ = _aac_split_id3(data)
            if len(audio) >= 2 and audio[0] == 0xFF and (audio[1] & 0xF6) == 0xF0:
                return "aac"
        except OSError:
            pass
        return "mp3"
    if magic:
        return magic
    return engine_from_format_name(format_name, filename or str(path)) or "mp3"


def extension_for_engine(engine: str) -> str:
    return {"mp3": "mp3", "wav": "wav", "aac": "aac", "flac": "flac", "ogg": "ogg", "mp4": "m4a"}.get(engine, "mp3")


def mime_for_engine(engine: str, ext: str | None = None) -> str:
    return MIME_BY_EXT.get((ext or extension_for_engine(engine)).lower(), "application/octet-stream")


# ---------------------------------------------------------------------------
# Reading tags
# ---------------------------------------------------------------------------
def _first(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return str(value[0]) if value else ""
    return str(value)


def _int_first(value: Any, default: int = 0) -> int:
    text = _first(value).split("/")[0].strip()
    try:
        return int(text)
    except ValueError:
        return default


def _int_from_text(text: Any, default: int = 0) -> int:
    m = re.match(r"\s*(\d+)", str(text or ""))
    return int(m.group(1)) if m else default


def _empty_fields() -> dict:
    return {
        "title": "",
        "performers": [],
        "place": "",
        "location_category": "",
        "maqamat": [],
        "lyricists": [],
        "subtitle": "",
        "riwaya_conductor": "",
        "genre": "",
        "recording_date": "",
        "synced_lyrics": [],
        "track_number": 1,
        "disc_number": 1,
        "compilation": False,
        "artwork_sha256": "",
        "artwork_bytes": None,
        "artwork_mime": "",
        "publisher": "",
        "private_rating": None,
        "private_comment": "",
        "location_link": "",
        "track_id": "",
        "content_fingerprint_tag": "",
        "copyright": "",
    }


def _id3_from_bytes(raw: bytes | None) -> ID3 | None:
    if not raw:
        return None
    try:
        return ID3(io.BytesIO(raw))
    except Exception:
        try:
            return ID3(raw)
        except Exception:
            return None


def _extract_id3(tags: ID3 | None) -> dict:
    f = _empty_fields()
    if tags is None:
        return f

    def text_of(frame_id: str) -> str:
        fr = tags.get(frame_id)
        if fr is None:
            return ""
        try:
            vals = fr.text
            return str(vals[0]) if vals else ""
        except Exception:
            return str(fr)

    def list_of(frame_id: str) -> list[str]:
        fr = tags.get(frame_id)
        if fr is None:
            return []
        try:
            return [str(x) for x in fr.text if str(x) != ""]
        except Exception:
            return []

    f["title"] = text_of("TIT2")
    f["performers"] = list_of("TPE1")
    f["place"] = text_of("TALB")
    f["location_category"] = text_of("TPE2")
    f["maqamat"] = list_of("TCOM")
    f["lyricists"] = list_of("TEXT")
    f["subtitle"] = text_of("TIT3")
    f["riwaya_conductor"] = text_of("TPE3")
    f["genre"] = text_of("TCON")
    f["recording_date"] = text_of("TDRC")
    f["track_number"] = _int_from_text(text_of("TRCK"), 1)
    f["disc_number"] = _int_from_text(text_of("TPOS"), 1)
    f["compilation"] = text_of("TCMP").strip().lower() in ("1", "true", "yes")
    f["publisher"] = text_of("TPUB")
    f["copyright"] = text_of("TCOP")

    for apic in tags.getall("APIC"):
        if int(getattr(apic, "type", 0)) == 3:
            data = bytes(apic.data)
            f["artwork_bytes"] = data
            f["artwork_sha256"] = hashlib.sha256(data).hexdigest()
            f["artwork_mime"] = str(getattr(apic, "mime", "") or "")
            break

    popms = tags.getall("POPM")
    if popms:
        rating = int(getattr(popms[0], "rating", 0) or 0)
        if 1 <= rating <= 5:
            f["private_rating"] = rating

    comms = tags.getall("COMM")
    chosen = next((c for c in comms if getattr(c, "lang", "") == "ara"), None) or (comms[0] if comms else None)
    if chosen is not None:
        try:
            f["private_comment"] = str(chosen.text[0]) if chosen.text else ""
        except Exception:
            f["private_comment"] = ""

    def txxx(desc: str) -> str:
        fr = tags.get(f"TXXX:{desc}")
        if fr is None:
            return ""
        try:
            return str(fr.text[0]) if fr.text else ""
        except Exception:
            return ""

    f["location_link"] = txxx("TAHBEER_LOCATION_LINK")
    f["track_id"] = txxx("TAHBEER_TRACK_ID")
    f["content_fingerprint_tag"] = txxx("TAHBEER_CONTENT_FINGERPRINT")

    sylts = tags.getall("SYLT")
    entries: list[dict] = []
    for sylt in sylts[:1]:
        for item in getattr(sylt, "text", []) or []:
            try:
                text, ms = item[0], item[1]
                entries.append({"start_ms": half_up_ms(float(ms)), "text": str(text)})
            except Exception:
                continue
    f["synced_lyrics"] = entries
    return f


def _extract_vorbis(tags: Any, pictures: list[Any] | None = None) -> dict:
    f = _empty_fields()
    if tags is None:
        return f

    def get(key: str) -> list[str]:
        try:
            vals = tags.get(key) or []
        except Exception:
            vals = []
        if isinstance(vals, str):
            vals = [vals]
        return [str(v) for v in vals if str(v) != ""]

    def first(key: str) -> str:
        vals = get(key)
        return vals[0] if vals else ""

    f["title"] = first("title")
    f["performers"] = get("artist")
    f["place"] = first("album")
    f["location_category"] = first("albumartist")
    f["maqamat"] = get("composer")
    f["lyricists"] = get("lyricist")
    f["subtitle"] = first("subtitle")
    f["riwaya_conductor"] = first("conductor")
    f["genre"] = first("genre")
    f["recording_date"] = first("date")
    f["track_number"] = _int_from_text(first("tracknumber"), 1)
    f["disc_number"] = _int_from_text(first("discnumber"), 1)
    f["compilation"] = first("compilation").strip().lower() in ("1", "true", "yes")
    f["publisher"] = first("publisher")
    f["copyright"] = first("copyright")
    f["location_link"] = first("tahbeer_location_link")
    f["track_id"] = first("tahbeer_track_id")
    f["content_fingerprint_tag"] = first("tahbeer_content_fingerprint")
    rating = _int_from_text(first("rating"), 0)
    f["private_rating"] = rating if 1 <= rating <= 5 else None
    f["private_comment"] = first("comment")

    lyrics_raw = first("syncedlyrics")
    if lyrics_raw:
        entries: list[dict] = []
        for line in lyrics_raw.replace("\x1e", "\n").split("\n"):
            if ":" not in line:
                continue
            ms, text = line.split(":", 1)
            try:
                entries.append({"start_ms": half_up_ms(float(ms)), "text": text})
            except ValueError:
                continue
        f["synced_lyrics"] = entries

    # Pictures: FLAC has .pictures; OggVorbis exposes decoded METADATA_BLOCK_PICTURE.
    pics = pictures or []
    if not pics:
        b64s = get("metadata_block_picture")
        for raw_b64 in b64s:
            try:
                pics.append(Picture(base64.b64decode(raw_b64)))
            except Exception:
                continue
    for pic in pics:
        if int(getattr(pic, "type", 0)) == 3:
            data = bytes(pic.data)
            f["artwork_bytes"] = data
            f["artwork_sha256"] = hashlib.sha256(data).hexdigest()
            f["artwork_mime"] = str(getattr(pic, "mime", "") or "")
            break
    return f


def _mp4_mime(data: bytes) -> str:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    return "image/jpeg"


def _extract_mp4(tags: Any) -> dict:
    f = _empty_fields()
    if tags is None:
        return f

    def first(key: str) -> str:
        try:
            vals = tags.get(key)
        except Exception:
            return ""
        if vals is None:
            return ""
        if isinstance(vals, (list, tuple)):
            return str(vals[0]) if vals else ""
        return str(vals)

    def lst(key: str) -> list[str]:
        try:
            vals = tags.get(key)
        except Exception:
            return []
        if vals is None:
            return []
        if not isinstance(vals, (list, tuple)):
            vals = [vals]
        return [str(v) for v in vals if str(v) != ""]

    def freeform(name: str) -> list[str]:
        key = FREEFORM_PREFIX + name
        try:
            vals = tags.get(key)
        except Exception:
            return []
        if vals is None:
            return []
        if not isinstance(vals, (list, tuple)):
            vals = [vals]
        out: list[str] = []
        for item in vals:
            raw = bytes(item) if not isinstance(item, str) else item.encode("utf-8")
            try:
                out.append(raw.decode("utf-8"))
            except UnicodeDecodeError:
                out.append(raw.decode("utf-8", "replace"))
        return [x for x in out if x != ""]

    f["title"] = first("\xa9nam")
    f["performers"] = lst("\xa9ART")
    f["place"] = first("\xa9alb")
    f["location_category"] = first("aART")
    f["maqamat"] = lst("\xa9wrt")
    f["lyricists"] = freeform("LYRICIST")
    f["subtitle"] = "\x1f".join(freeform("SUBTITLE"))
    f["riwaya_conductor"] = "\x1f".join(freeform("CONDUCTOR"))
    f["genre"] = first("\xa9gen")
    f["recording_date"] = first("\xa9day")
    f["publisher"] = "\x1f".join(freeform("PUBLISHER"))
    f["location_link"] = "\x1f".join(freeform("LOCATION_LINK"))
    f["track_id"] = "\x1f".join(freeform("TRACK_ID"))
    f["content_fingerprint_tag"] = "\x1f".join(freeform("CONTENT_FINGERPRINT"))
    f["private_comment"] = first("\xa9cmt")
    f["copyright"] = first("cprt")

    trkn = tags.get("trkn")
    if trkn:
        try:
            f["track_number"] = int(trkn[0][0])
        except Exception:
            f["track_number"] = 1
    disk = tags.get("disk")
    if disk:
        try:
            f["disc_number"] = int(disk[0][0])
        except Exception:
            f["disc_number"] = 1
    cpil = tags.get("cpil")
    try:
        f["compilation"] = bool(cpil[0]) if cpil else False
    except Exception:
        f["compilation"] = bool(cpil)

    rtng = tags.get("rtng")
    if isinstance(rtng, (list, tuple)) and rtng:
        rtng = rtng[0]
    try:
        rating = int(rtng) if rtng is not None else 0
        f["private_rating"] = rating if 1 <= rating <= 5 else None
    except (TypeError, ValueError):
        pass

    covr = tags.get("covr")
    if covr:
        try:
            data = bytes(covr[0])
        except Exception:
            data = b""
        if data:
            f["artwork_bytes"] = data
            f["artwork_sha256"] = hashlib.sha256(data).hexdigest()
            f["artwork_mime"] = _mp4_mime(data)

    syl = freeform("SYNCEDLYRICS")
    entries: list[dict] = []
    for raw in syl:
        for line in raw.split("\x1e"):
            if ":" not in line:
                continue
            ms, text = line.split(":", 1)
            try:
                entries.append({"start_ms": half_up_ms(float(ms)), "text": text})
            except ValueError:
                continue
    f["synced_lyrics"] = entries
    return f


@dataclass
class ReadResult:
    engine: str
    fields: dict
    private_envelopes: list[dict | None] = field(default_factory=list)
    private_raw: list[bytes | None] = field(default_factory=list)
    trailing_envelope: dict | None = None
    trailing_raw: bytes | None = None
    tags_present: bool = False
    readable: bool = True
    error: str | None = None


def read_tags_and_provenance(path: str | Path, engine: str | None = None, format_name: str | None = None) -> ReadResult:
    """Read embedded metadata fields and provenance envelopes from a file without
    modifying it. Trailing provenance bytes are ignored for tag parsing."""
    path = str(path)
    engine = engine or resolve_engine(path, format_name)
    data_with_trailer = Path(path).read_bytes()
    data, trailer_raw = split_trailer(data_with_trailer)
    trailing_env = parse_envelope(trailer_raw) if trailer_raw else None
    private_envs: list[dict | None] = []
    fields = _empty_fields()
    tags_present = False
    tmpdir = tempfile.mkdtemp(prefix="tb_read_")
    tmp = os.path.join(tmpdir, "in." + extension_for_engine(engine))
    try:
        Path(tmp).write_bytes(data)
        if engine in ("mp3", "wav"):
            if engine == "wav":
                # Mutagen needs a clean RIFF file with our extra chunk removed.
                Path(tmp).write_bytes(_wav_strip_extra(data))
                f = WAVE(tmp)
            else:
                f = MP3(tmp)
            tags = f.tags
            if tags is not None:
                tags_present = True
                fields = _extract_id3(tags)
                for priv in tags.getall("PRIV"):
                    if priv.owner == PRIV_OWNER:
                        raw = bytes(priv.data)
                        private_envs.append(parse_envelope(raw))
            if engine == "wav":
                raw = _wav_read_provenance(data)
                if raw is not None:
                    private_envs.append(parse_envelope(raw))
                    tags_present = True
        elif engine == "aac":
            audio, id3_raw = _aac_split_id3(data)
            tags = _id3_from_bytes(id3_raw)
            if tags is not None:
                tags_present = True
                fields = _extract_id3(tags)
                for priv in tags.getall("PRIV"):
                    if priv.owner == PRIV_OWNER:
                        private_envs.append(parse_envelope(bytes(priv.data)))
        elif engine == "flac":
            fl = FLAC(tmp)
            tags = fl.tags
            if tags is not None or fl.pictures:
                tags_present = True
            fields = _extract_vorbis(tags, list(fl.pictures))
            raw = _flac_read_app(data)
            if raw is not None:
                private_envs.append(parse_envelope(raw))
                tags_present = True
        elif engine == "ogg":
            og = OggVorbis(tmp)
            if og.tags is not None:
                tags_present = True
            pics = []
            try:
                pics = list(og.pictures)
            except Exception:
                pics = []
            fields = _extract_vorbis(og.tags, pics)
            raw = None
            try:
                vals = og.tags.get("tahbeer_provenance") if og.tags else None
                if vals:
                    raw = (vals[0] if isinstance(vals, list) else vals).encode("utf-8")
            except Exception:
                raw = None
            if raw is not None:
                private_envs.append(parse_envelope(raw))
                tags_present = True
        elif engine == "mp4":
            mt = MP4(tmp)
            if mt.tags is not None:
                tags_present = True
                fields = _extract_mp4(mt.tags)
            raw = _mp4_read_uuid(data)
            if raw is not None:
                private_envs.append(parse_envelope(raw))
                tags_present = True
        else:
            return ReadResult(engine=engine, fields=fields, readable=False, error="unsupported_format")
    except Exception as exc:
        return ReadResult(engine=engine, fields=fields, readable=False, error=str(exc)[:300])
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    # Filter out None envelopes but keep raw marker? None means malformed envelope.
    return ReadResult(
        engine=engine,
        fields=fields,
        private_envelopes=private_envs,
        trailing_envelope=trailing_env,
        trailing_raw=trailer_raw,
        tags_present=tags_present,
    )


def extract_signing_fields(fields: dict) -> dict:
    """Subset of fields covered by the signature (as physically read)."""
    return {
        "title": fields.get("title", ""),
        "performers": list(fields.get("performers") or []),
        "place": fields.get("place", ""),
        "location_category": fields.get("location_category", ""),
        "maqamat": list(fields.get("maqamat") or []),
        "lyricists": list(fields.get("lyricists") or []),
        "subtitle": fields.get("subtitle", ""),
        "riwaya_conductor": fields.get("riwaya_conductor", ""),
        "genre": fields.get("genre", ""),
        "recording_date": fields.get("recording_date", ""),
        "synced_lyrics": list(fields.get("synced_lyrics") or []),
        "track_number": int(fields.get("track_number") or 1),
        "disc_number": int(fields.get("disc_number") or 1),
        "compilation": bool(fields.get("compilation")),
        "artwork_sha256": fields.get("artwork_sha256", ""),
        "publisher": fields.get("publisher", ""),
        "content_fingerprint": fields.get("content_fingerprint_tag", ""),
    }


# ---------------------------------------------------------------------------
# Writing tags
# ---------------------------------------------------------------------------
def _make_id3(fields: dict, envelope_json: str, include_priv: bool = True) -> ID3:
    tags = ID3()
    tags.add(TIT2(encoding=3, text=[_norm_scalar(fields.get("title"))]))
    performers = [str(p) for p in (fields.get("performers") or []) if str(p)]
    if performers:
        tags.add(TPE1(encoding=3, text=performers))
    if fields.get("place"):
        tags.add(TALB(encoding=3, text=[fields["place"]]))
    if fields.get("location_category"):
        tags.add(TPE2(encoding=3, text=[fields["location_category"]]))
    maqamat = [str(p) for p in (fields.get("maqamat") or []) if str(p)]
    if maqamat:
        tags.add(TCOM(encoding=3, text=maqamat))
    lyricists = [str(p) for p in (fields.get("lyricists") or []) if str(p)]
    if lyricists:
        tags.add(TEXT(encoding=3, text=lyricists))
    if fields.get("subtitle"):
        tags.add(TIT3(encoding=3, text=[fields["subtitle"]]))
    if fields.get("riwaya_conductor"):
        tags.add(TPE3(encoding=3, text=[fields["riwaya_conductor"]]))
    genre = fields.get("genre") or ""
    tags.add(TCON(encoding=3, text=[genre]))
    rdate = fields.get("recording_date") or ""
    if rdate:
        tags.add(TDRC(encoding=3, text=[rdate]))
    tags.add(TRCK(encoding=3, text=[str(int(fields.get("track_number") or 1))]))
    tags.add(TPOS(encoding=3, text=[str(int(fields.get("disc_number") or 1))]))
    tags.add(TCMP(encoding=3, text=["1" if fields.get("compilation") else ""]))
    artwork = fields.get("artwork_bytes")
    if artwork:
        mime = fields.get("artwork_mime") or ("image/png" if bytes(artwork[:8]) == b"\x89PNG\r\n\x1a\n" else "image/jpeg")
        tags.add(APIC(encoding=3, mime=mime, type=3, desc="Front Cover", data=bytes(artwork)))
    if fields.get("publisher"):
        tags.add(TPUB(encoding=3, text=[fields["publisher"]]))
    rating = fields.get("private_rating")
    if rating is not None:
        tags.add(POPM(email="", rating=int(rating), count=0))
    if fields.get("private_comment"):
        tags.add(COMM(encoding=3, lang="ara", desc="", text=[str(fields["private_comment"])]))
    if fields.get("location_link"):
        tags.add(TXXX(encoding=3, desc="TAHBEER_LOCATION_LINK", text=[fields["location_link"]]))
    if fields.get("track_id"):
        tags.add(TXXX(encoding=3, desc="TAHBEER_TRACK_ID", text=[fields["track_id"]]))
    if fields.get("content_fingerprint"):
        tags.add(TXXX(encoding=3, desc="TAHBEER_CONTENT_FINGERPRINT", text=[fields["content_fingerprint"]]))
    tags.add(TCOP(encoding=3, text=[COPYRIGHT_VALUE]))
    entries = fields.get("synced_lyrics") or []
    if entries:
        sylt_entries = [(str(e.get("text", "")), half_up_ms(float(e.get("start_ms", 0)))) for e in entries]
        tags.add(SYLT(encoding=3, lang="ara", format=2, type=1, desc="", text=sylt_entries))
    if include_priv:
        env_bytes = envelope_json.encode("utf-8")
        tags.add(PRIV(owner=PRIV_OWNER, data=env_bytes))
    return tags


def _id3_bytes(fields: dict, envelope_json: str) -> bytes:
    tags = _make_id3(fields, envelope_json)
    buf = io.BytesIO()
    tags.save(buf, v2_version=4)
    return buf.getvalue()


def _vorbis_set(tags: Any, fields: dict) -> None:
    """Populate an empty Vorbis-comment mapping from metadata fields."""

    def put(key: str, value: str | None) -> None:
        if value is not None and value != "":
            tags[key] = [value]

    def put_list(key: str, values: list[str]) -> None:
        vals = [str(v) for v in values if str(v) != ""]
        if vals:
            tags[key] = vals

    put("TITLE", fields.get("title") or "")
    put_list("ARTIST", list(fields.get("performers") or []))
    put("ALBUM", fields.get("place") or "")
    put("ALBUMARTIST", fields.get("location_category") or "")
    put_list("COMPOSER", list(fields.get("maqamat") or []))
    put_list("LYRICIST", list(fields.get("lyricists") or []))
    put("SUBTITLE", fields.get("subtitle") or "")
    put("CONDUCTOR", fields.get("riwaya_conductor") or "")
    put("GENRE", fields.get("genre") or "")
    put("DATE", fields.get("recording_date") or "")
    put("TRACKNUMBER", str(int(fields.get("track_number") or 1)))
    put("DISCNUMBER", str(int(fields.get("disc_number") or 1)))
    put("COMPILATION", "1" if fields.get("compilation") else "")
    put("PUBLISHER", fields.get("publisher") or "")
    if fields.get("private_rating") is not None:
        put("RATING", str(int(fields["private_rating"])))
    put("COMMENT", fields.get("private_comment") or "")
    put("TAHBEER_LOCATION_LINK", fields.get("location_link") or "")
    put("TAHBEER_TRACK_ID", fields.get("track_id") or "")
    put("TAHBEER_CONTENT_FINGERPRINT", fields.get("content_fingerprint") or "")
    put("COPYRIGHT", COPYRIGHT_VALUE)
    synced = serialize_lyrics(fields.get("synced_lyrics") or [])
    if synced:
        tags["SYNCEDLYRICS"] = [synced.replace("\x1e", "\n")]


def _picture_from_fields(fields: dict) -> Picture | None:
    artwork = fields.get("artwork_bytes")
    if not artwork:
        return None
    data = bytes(artwork)
    pic = Picture()
    pic.type = 3
    pic.mime = fields.get("artwork_mime") or ("image/png" if data[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg")
    pic.desc = "Front Cover"
    pic.data = data
    return pic


def _write_vorbis_tags(path: str, engine: str, fields: dict, envelope_json: str) -> None:
    fields = dict(fields)
    target = FLAC(path) if engine == "flac" else OggVorbis(path)
    if engine == "flac":
        target.clear_pictures()
    # Remove every existing Vorbis comment, including old private provenance.
    try:
        target.delete()
    except Exception:
        pass
    _vorbis_set(target, fields)
    if engine == "ogg":
        # OGG keeps the envelope in a private Vorbis comment.
        target["TAHBEER_PROVENANCE"] = [envelope_json]
    pic = _picture_from_fields(fields)
    if pic:
        if engine == "flac":
            target.add_picture(pic)
        else:
            # OGG artwork lives in a base64 METADATA_BLOCK_PICTURE Vorbis comment.
            target["METADATA_BLOCK_PICTURE"] = [base64.b64encode(pic.write()).decode("ascii")]
    target.save()


def _write_mp4_tags(path: str, fields: dict) -> None:
    mt = MP4(path)
    try:
        mt.delete()
    except Exception:
        pass
    if mt.tags is None:
        mt.add_tags()
    t = mt.tags
    t["\xa9nam"] = [_norm_scalar(fields.get("title"))]
    performers = [str(p) for p in (fields.get("performers") or []) if str(p)]
    if performers:
        t["\xa9ART"] = performers
    if fields.get("place"):
        t["\xa9alb"] = [fields["place"]]
    if fields.get("location_category"):
        t["aART"] = [fields["location_category"]]
    maqamat = [str(p) for p in (fields.get("maqamat") or []) if str(p)]
    if maqamat:
        t["\xa9wrt"] = maqamat
    if fields.get("genre"):
        t["\xa9gen"] = [fields["genre"]]
    if fields.get("recording_date"):
        t["\xa9day"] = [fields["recording_date"]]
    t["trkn"] = [(int(fields.get("track_number") or 1), 0)]
    t["disk"] = [(int(fields.get("disc_number") or 1), 0)]
    t["cpil"] = True if fields.get("compilation") else False
    if fields.get("private_rating") is not None:
        t["rtng"] = [int(fields["private_rating"])]
    if fields.get("private_comment"):
        t["\xa9cmt"] = [str(fields["private_comment"])]
    t["cprt"] = [COPYRIGHT_VALUE]

    def ff(name: str, values: list[str]) -> None:
        vals = [v for v in values if v]
        if vals:
            t[FREEFORM_PREFIX + name] = [MP4FreeForm(v.encode("utf-8")) for v in vals]

    ff("LYRICIST", [str(v) for v in fields.get("lyricists") or []])
    if fields.get("subtitle"):
        ff("SUBTITLE", [fields["subtitle"]])
    if fields.get("riwaya_conductor"):
        ff("CONDUCTOR", [fields["riwaya_conductor"]])
    if fields.get("publisher"):
        ff("PUBLISHER", [fields["publisher"]])
    if fields.get("location_link"):
        ff("LOCATION_LINK", [fields["location_link"]])
    if fields.get("track_id"):
        ff("TRACK_ID", [fields["track_id"]])
    if fields.get("content_fingerprint"):
        ff("CONTENT_FINGERPRINT", [fields["content_fingerprint"]])
    synced = serialize_lyrics(fields.get("synced_lyrics") or [])
    if synced:
        ff("SYNCEDLYRICS", [synced])
    artwork = fields.get("artwork_bytes")
    if artwork:
        data = bytes(artwork)
        fmt = MP4Cover.FORMAT_PNG if data[:8] == b"\x89PNG\r\n\x1a\n" else MP4Cover.FORMAT_JPEG
        t["covr"] = [MP4Cover(data, imageformat=fmt)]
    mt.save()


def write_tagged_file(
    src_path: str | Path,
    dst_path: str | Path,
    fields: dict,
    *,
    engine: str | None = None,
    format_name: str | None = None,
    dst_ext: str | None = None,
) -> dict:
    """Write metadata fields, container-native provenance, and trailing record.

    ``fields`` must include the metadata fields, content_fingerprint, track_id,
    track_number and (for download copies) publisher/private rating/comment.
    Returns the envelope that was embedded and signed.
    """
    src_path = str(src_path)
    dst_path = str(dst_path)
    engine = engine or resolve_engine(src_path, format_name)
    ext = dst_ext or extension_for_engine(engine)
    fields = dict(fields)
    fields["compilation"] = True
    fields["disc_number"] = 1
    fields["copyright"] = COPYRIGHT_VALUE
    envelope = build_envelope(fields)
    envelope_json = _envelope_json(envelope)

    src_data, _ = read_file_split(src_path)  # strip any existing trailing record
    Path(dst_path).parent.mkdir(parents=True, exist_ok=True)

    if engine in ("mp3", "wav", "aac"):
        if engine == "aac":
            audio, _ = _aac_split_id3(src_data)
            out = _id3_bytes(fields, envelope_json) + audio
        else:
            # Write ID3 to a scratch copy via mutagen.
            Path(dst_path).write_bytes(_wav_strip_extra(src_data) if engine == "wav" else src_data)
            if engine == "wav":
                wf = WAVE(dst_path)
                if wf.tags is None:
                    wf.add_tags()
                fresh = _make_id3(fields, envelope_json, include_priv=False)
                wf.tags.clear()
                wf.tags.update(fresh)
                wf.tags.version = (2, 4, 0)
                wf.save(v2_version=4)
                out = Path(dst_path).read_bytes()
                out = _wav_add_provenance(out, envelope_json)
            else:
                mf = MP3(dst_path)
                mf.tags = _make_id3(fields, envelope_json)
                mf.save(v2_version=4)
                out = Path(dst_path).read_bytes()
        out += make_trailer(envelope)
        Path(dst_path).write_bytes(out)
        return envelope

    # Other containers need a clean scratch copy (no trailer, no private blocks).
    scratch = dst_path + ".work." + ext
    clean = src_data
    if engine == "flac":
        clean = _flac_strip_app(clean)
    elif engine == "mp4":
        clean = _mp4_strip_uuid(clean)
    elif engine == "ogg":
        # mutagen overwrites comments including old TAHBEER_PROVENANCE on save
        pass
    Path(scratch).write_bytes(clean)
    try:
        if engine in ("flac", "ogg"):
            _write_vorbis_tags(scratch, engine, fields, envelope_json)
        elif engine == "mp4":
            _write_mp4_tags(scratch, fields)
        else:
            raise ValueError(f"Unsupported engine: {engine}")
        out = Path(scratch).read_bytes()
        if engine == "flac":
            out = _flac_add_app(out, envelope_json)
        elif engine == "mp4":
            out = _mp4_add_uuid(out, envelope_json)
        out += make_trailer(envelope)
        Path(dst_path).write_bytes(out)
    finally:
        try:
            os.remove(scratch)
        except OSError:
            pass
    return envelope


# ---------------------------------------------------------------------------
# Fingerprints
# ---------------------------------------------------------------------------
def content_fingerprint(path: str | Path) -> str:
    """SHA-256 of decoded audio payload (16 kHz mono signed 16-bit PCM)."""
    cmd = [
        settings.ffmpeg_bin, "-v", "error", "-nostdin", "-i", str(path),
        "-map", "0:a:0", "-vn", "-sn", "-dn", "-f", "s16le", "-ac", "1", "-ar", "16000", "pipe:1",
    ]
    h = hashlib.sha256()
    with ffmpeg_slot():
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        assert proc.stdout is not None
        total = 0
        try:
            while True:
                chunk = proc.stdout.read(1024 * 256)
                if not chunk:
                    break
                total += len(chunk)
                h.update(chunk)
        finally:
            stderr = proc.stderr.read() if proc.stderr else b""
            rc = proc.wait()
    if rc != 0 or total == 0:
        raise RuntimeError("Unable to decode audio payload: " + stderr.decode("utf-8", "replace")[:200])
    return "sha256:" + h.hexdigest()


def decode_pcm(path: str | Path, sample_rate: int = 8000, mono_channels: int = 1) -> bytes:
    cmd = [
        settings.ffmpeg_bin, "-v", "error", "-nostdin", "-i", str(path),
        "-map", "0:a:0", "-vn", "-f", "s16le", "-ac", str(mono_channels), "-ar", str(sample_rate), "pipe:1",
    ]
    with ffmpeg_slot():
        proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError("ffmpeg decode failed: " + proc.stderr.decode("utf-8", "replace")[:200])
    return proc.stdout


def acoustic_fingerprint(path: str | Path) -> str:
    """Chromaprint when fpcalc is installed (free/libchromaprint); deterministic
    spectral-band fallback otherwise. Both are payload-only and metadata-free."""
    fpcalc = shutil.which(settings.fpcalc_bin) or (settings.fpcalc_bin if Path(settings.fpcalc_bin).exists() else None)
    if fpcalc:
        try:
            proc = subprocess.run([fpcalc, "-json", "-length", "120", str(path)], capture_output=True, timeout=90)
            if proc.returncode == 0:
                obj = json.loads(proc.stdout.decode("utf-8", "replace"))
                fp = obj.get("fingerprint")
                if fp:
                    return "chromaprint:" + str(fp)
        except Exception:
            pass
    import numpy as np

    raw = decode_pcm(path, 8000, 1)
    samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    frame = 2048
    hop = 2048
    if len(samples) < frame:
        samples = np.pad(samples, (0, frame - len(samples)))
    bands = [(60, 120), (120, 180), (180, 260), (260, 380), (380, 540), (540, 760), (760, 1050), (1050, 1500), (1500, 2200), (2200, 3200)]
    freqs = np.fft.rfftfreq(frame, 1.0 / 8000)
    window = np.hanning(frame)
    steps: list[int] = []
    for start in range(0, len(samples) - frame + 1, hop):
        spec = np.abs(np.fft.rfft(samples[start:start + frame] * window))
        vals = []
        for lo, hi in bands:
            mask = (freqs >= lo) & (freqs < hi)
            vals.append(float(np.log1p(spec[mask].mean() * 8.0)))
        # quantize each band into 4 bits over a bounded range
        for v in vals:
            steps.append(int(max(0, min(15, round(v * 15 / 4.0)))))
    digest = hashlib.sha256(bytes(steps)).hexdigest()[:40]
    return "spectral:" + digest


# ---------------------------------------------------------------------------
# Artwork / SSRF-safe remote artwork is in media.py; helpers here are pure
# ---------------------------------------------------------------------------
def strip_private_envelope(path: str | Path) -> None:
    """Not normally needed; re-tagging strips and re-adds automatically."""
    _ = path


def is_audio_extension(filename: str) -> bool:
    return Path(filename or "").suffix.lower().lstrip(".") in SUPPORTED_EXTENSIONS
