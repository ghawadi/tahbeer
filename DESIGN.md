# Tahbeer — Design Document

This document describes **what Tahbeer is**, **how it is built**, and the **rules that make it trustworthy**: information architecture, data model, media pipeline, byte-level provenance/tagging/signing, workflows, security and search/indexing.

For visual design and UI conventions see [STYLE.md](STYLE.md). For setup and operations see [README.md](README.md).

---

## 1. Product goals & principles

1. **Arabic-first, truly bilingual.** Arabic is the default language and RTL is the default direction, but English is a first-class mirror: every public page, staff screen, API error and email exists in both languages, with locale-prefixed URLs (`/ar/...`, `/en/...`).
2. **Curated, not scraped.** Audio becomes public only after analysis and editorial review by the curation team. Metadata is structured (genre hierarchy, maqamat, riwaya, places, Quran/hadith references) rather than free-form tags alone.
3. **Provenance you can verify offline-from-the-platform.** Every master and every download copy embeds signed metadata, a private provenance envelope and a trailing record; fingerprints tie content to an immutable registry. A `Tahbeer` copyright tag alone proves nothing.
4. **Free-only tooling.** Every runtime dependency is open source, self-hosted or free of charge: SQLite/FTS5, FFmpeg, faster-whisper / CTranslate2 (local Arabic ASR), Chromaprint, Ed25519, OpenStreetMap, quran.ws SVG pages, bundled OFL fonts. Optional SMTP/SMS/Google OAuth use free tiers or self-hosted gateways.
5. **One deployable unit.** A single container runs the API, serves the SPA and drains a durable job queue. SQLite in WAL mode keeps the operational surface small.
6. **Nothing stubbed.** Review queues, lyrics alignment, recommendations, notifications, analytics, error grouping, audit log, retention, safeguards and search are implemented end to end.

### Non-goals
- Live streaming or social feeds.
- Audio sales/payments (no payment code exists).
- Multi-tenant organisations.
- Horizontal scaling of workers: the in-process worker assumes a single application process (`--workers 1`).

---

## 2. Roles & actors

| Role | Surface | Capabilities |
|---|---|---|
| Visitor | Public | Browse, search, play, view lyrics/Mushaf/hadith/map/timeline, verify files, submit feedback, **upload recordings as a guest** (with optional contact email and browser-saved tracking token), register/login, submit corrections (with contact email or signed-in account) |
| `REGISTERED` (listener) | Public | Favorites, playlists, ratings (1–5), private comments, uploads, per-user signed download copies, notifications, corrections/feedback history, settings, account deletion |
| `REVIEWER` | Staff | Dashboard, jobs view, upload queue review (approve/reject), tracks list/edit, lyrics queue/editor/generate/approve, corrections queue (evidence viewing, approve/reject) |
| `ADMIN` | Staff | Everything reviewers have **plus** feedback responses, sections, full taxonomy/performers/places, users & roles, analytics + CSV, error management, audit log, recommendation tuning, hadith corpora, settings, unlimited direct/batch add (no file-count or time/rate cap), retag-all, retention maintenance |

Safeguards:
- Staff console uses a **separate session cookie** from the public site; admin-only routes are enforced on the server per endpoint.
- The last active admin cannot be demoted, deleted or blocked; an admin cannot delete themselves through the user-management delete route (they use account self-deletion from Settings, which also blocks if they are the last admin).
- Reviewer accounts cannot reach admin-only endpoints (403), and role changes/password resets/invites are audit-logged.
- Deleting a user revokes their sessions, handles owned rows explicitly (uploads, playlists, etc.) and records an audit entry.

---

## 3. Information architecture

### 3.1 Public routes (`/{locale}/...`, locale ∈ `ar|en`)

| Route | Page | Notes |
|---|---|---|
| `/` | redirect | → `/ar` (or saved locale) |
| `/{locale}` | Home | Hero, curated & seasonal sections (seasonal titles use «نفحات … / … Reflections»), latest, popular performers, genres, featured |
| `/{locale}/browse` | Browse & search | Full-text + structured facets, sort/order, card/list views, URL-synced |
| `/{locale}/tracks/:idOrSlug` | Track detail | Single information panel (waveform/player actions, performers, place/date, refs, rating/comment, download), synced lyrics section, correction CTA limited to title/type/performer/place/date; staff tools inline if staff signed in |
| `/{locale}/performers`, `/{locale}/performers/:id` | Performers & profile | Bio, photo, tracks, genres, places, stats |
| `/{locale}/map` | Map | Clustered places with track counts across Saudi Arabia/Egypt/Yemen |
| `/{locale}/timeline` | Timeline | Recording eras, zoom levels, grouping |
| `/{locale}/mushaf` | Mushaf | Vector pages, ayah selection, riwaya filter, recitations from ayah timing |
| `/{locale}/hadith` | Hadith browser | Cascading book → chapter → hadith with linked recordings |
| `/{locale}/library` | My library | Favorites, playlists (reorder, bulk), uploads shortcut |
| `/{locale}/upload`, `/{locale}/my-uploads` | Upload & status | Open to everyone (signed in or guest): drag/drop, metadata form with free-text performers/place and friendly recording date, optional guest contact email, local preview; status timeline/rejection reason for account uploads via `/api/uploads/mine` and for guests via `localStorage`-saved access tokens |
| `/{locale}/verify` | Verify | Public provenance checker |
| `/{locale}/feedback`, `/{locale}/corrections` | Community | Submit + "my submissions"; evidence handling |
| `/{locale}/notifications` | Inbox | Mark read / read-all |
| `/{locale}/settings` | Account | Profile, locale, theme, playback speed, notification channels, password change, self-delete |
| `/{locale}/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email` | Auth | Bilingual, with dev-link affordance when no SMTP is configured |
| `*` | 404 | Bilingual |

### 3.2 Staff routes (`/{locale}/staff/...`)

`login` → authenticated shell (`StaffLayout`) with nav filtered by role:

- Dashboard (`/staff`)
- Uploads queue (`/staff/uploads`) and detail (`/staff/uploads/:uploadId`)
- Tracks (`/staff/tracks`) with edit modal, lyrics/retag/publish/unpublish/delete
- Lyrics (`/staff/lyrics`, `/staff/lyrics/:trackId`) — ADMIN/REVIEWER
- Add: direct & batch (`/staff/add`) — ADMIN/REVIEWER; batch-add is unlimited in file count and time/rate for ADMIN only (reviewers remain capped at 50 files per request)
- Corrections (`/staff/corrections`) — ADMIN/REVIEWER
- Admin-only: Feedback, Sections, Taxonomy, Performers, Places, Users, Analytics, Errors, Audit, Recommendations, Hadith, Settings

### 3.3 Locale handling
- `:locale` route segment is validated (`ar` or `en`); an invalid or missing locale redirects to the saved/preferred locale (`/ar` default).
- A runtime `I18nProvider` exposes `locale`, `l()` for inline `[ar, en]` tuple strings, `dir` and formatting helpers.
- `format.ts` renders **Western digits `0-9` only** in both locales: `Intl` uses `ar-SA-u-nu-latn` / `ar-SA-u-ca-…-nu-latn` in Arabic and `en-US` in English, with a `toWesternDigits()` guard converting any accidental Arabic-Indic or Extended Arabic-Indic digits; no Arabic-Indic digit strings appear in UI copy. Durations always use Latin digits (`mm:ss` / `hh:mm:ss`), and bytes/compact numbers use locale-aware but Latin-digit formatting.
- Dates are displayed in **both** Gregorian and Umm al-Qura Hijri calendars (`islamic-umalqura`, computed with the `hijridate` library on the backend for precision flags / spans, and `Intl` on the client). Recording dates carry a precision (`day`, `month`, `year`) and are rendered accordingly.
- The server sets the document shell (`lang="ar" dir="rtl"`); React updates `lang`/`dir` on locale switch. A tiny first-party `/theme-init.js` runs before paint and applies the saved or system theme.

---

## 4. System architecture

```
                    ┌──────────────────────────── single container ───────────────────────────┐
 Browser (SPA)  ──► │ Uvicorn / FastAPI                                                       │
  React 19 + Vite   │  ├─ Security middleware: CSP, HSTS, origin checks, body limits, rate     │
  Tailwind, hls.js  │  │  limits, security headers, robots/noindex rules                       │
  Leaflet, Recharts │  ├─ Routers: auth · public · library · media · staff_content · staff_admin│
                    │  ├─ Services: tagging/signing · media · pipeline · lyrics · search ·     │
                    │  │  discovery · track_service · analytics · notify · security             │
                    │  ├─ In-process worker pool (concurrent durable SQLite jobs, heartbeat)  │
                    │  ├─ Static SPA + /assets + /robots.txt + /sitemap.xml + /manifest        │
                    │  └─ SQLite (WAL) + local filesystem under /data                          │
                    └─────────────────────────────────────────────────────────────────────────┘
                                     │ optional, free
                                     ├─ SMTP (auth + notification email; log mode otherwise)
                                     ├─ SMS webhook / email-to-SMS gateway
                                     └─ Google OAuth (listener login only)
```

### 4.1 Backend modules (`backend/app/`)

| Module | Responsibility |
|---|---|
| `config.py` | Env-driven `Settings`, directory bootstrap, HMAC key management |
| `schema.sql`, `db.py` | Full schema, migrations-safe `CREATE IF NOT EXISTS`, helpers `one/rows/scalar/execute`, WAL connections |
| `security.py` | Argon2id hashing, password policy, sessions, cookies, role dependencies, HMAC-signed short-lived tokens (download links, access tokens), rate limiter |
| `tagging.py` | Container metadata read/write, signed payload, envelopes, trailers, fingerprints, verification signature checks |
| `media.py` | FFprobe/FFmpeg probing, normalization, HLS, waveform, artwork validation, SSRF-safe remote fetch, voice-activity/breath intervals, F0 quarter-tone maqam analysis, faster-whisper transcription (with legacy Vosk fallback) |
| `quran_match.py` | Normalized Quran token corpus, conservative weighted passage matching (partial or full surahs, basmala-aware) and transcript-word→ayah alignment |
| `tag_mapping.py` | Conservative raw-tag→track-field mapping by audio type root, snapshot value cleaning |
| `artwork.py` | Default 800×800 JPEG cover generator (Pillow BASIC layout + explicit Arabic reshaping/bidi, bundled IBM Plex Sans Arabic TTFs) embedding type, title, performer and place; avoids double-reversal on Raqm builds |
| `pipeline.py` | `analyze_upload` (v2: Whisper + Quran/maqam suggestions + tag mapping), reanalysis/migration jobs, `process_track`, `build_download_copy_job`, `generate lyrics job`, retag-all, artwork refresh, media reconciliation, outbox delivery |
| `track_service.py` | Resolve/validate metadata (find-or-create free-text performers/places), signed fields builder, version bump rules, master rewrite, registry insert, private-copy invalidation |
| `lyrics_engine.py`, `lyrics_align.py` | Lyrics drafts, validation, Whisper word-timestamp alignment to standard Quran/hadith/adhan units (with breath-silence DP fallback), approve/unpublish/delete |
| `search.py` | FTS5 index rebuild; Arabic normalization in application queries |
| `discovery.py` | Explainable recommendations, cold-start niches, trending score |
| `analytics.py`, `telemetry.py` | Event ingestion, rollups, error grouping/dedup, audit log, retention cleanup |
| `notify.py` | In-app notifications + outbox (`PENDING/SENT/SKIPPED/FAILED`), SMTP/log delivery, SMS gateway, bilingual templates |
| `jobs.py` | Durable job table, enqueue (dedupe, delay, max attempts), concurrent worker pool (atomic `BEGIN IMMEDIATE` claims, heartbeat, graceful shutdown), restart recovery (RUNNING → QUEUED), periodic schedulers |
| `locks.py` | Keyed reentrant resource locks serialising work on the same track/upload plus semaphores bounding concurrent FFmpeg and Whisper work |
| `seed.py` | Idempotent reference data (taxonomy incl. 20 riwayat, content updates), accounts, hadith, sections, demo catalog |
| `routers/*` | Pydantic-validated HTTP endpoints, serializers, moderation and permission checks |

### 4.2 Frontend modules (`frontend/src/`)

- `App.tsx` — route table, locale guards, staff layout nesting, error boundary, first-party pageview/error telemetry hook.
- `context/AppContexts.tsx` — `ThemeProvider`, `ToastProvider`, `AuthProvider`, `StaffAuthProvider`, `I18nProvider`.
- `context/PlayerContext.tsx` — global audio element, HLS attach/detach via hls.js with progressive fallback, queue/history, repeat/shuffle, sleep timer, speed, volume, Media Session metadata/handlers, 10-second play telemetry flush, current time, lyric sync clock, auto-suggestions when queue completes.
- `components/` — `PublicLayout` (header/nav/search/theme/language/footer + mini-player), `StaffLayout` (role-gated nav), `Player` (expanded bottom bar + synced lyrics + info panel), `tracks.tsx` (cards, rows, artwork, rating stars, download/verify chips, `AddToPlaylist`), `filters.tsx` (faceted filter rail), `Logo.tsx` (theme-aware colored brand lockup), `inputs.tsx` (friendly recording-date, free-text performer/place/tags inputs), `QuranRefs.tsx` (localized surah/ayah chips everywhere), shared form primitives, media helpers; `lib/tagLabels.ts` friendly container-tag names.
- `pages/` — one module per route; `pages/staff/` for the console.
- `lib/` — `api.ts` (typed fetch wrapper, error normalisation), `i18n.ts`, `format.ts`, `mushaf.ts` (SVG page loading/sanitizing with DOMPurify, ayah polygon mapping).

---

## 5. Data model

SQLite in WAL mode, foreign keys enabled. Tables grouped by domain (see `backend/app/schema.sql` for columns):

- **System/config**: `system_settings` (key/value JSON incl. admin-editable settings like trending weights, upload limits, recommendation tuning), `jobs`, `worker_heartbeat`.
- **Identity**: `users`, `sessions`, `auth_tokens`.
- **Taxonomy**: `genres` (tree with `parent_id`, path, names AR/EN, slug, position), `maqamat`, `riwayat` (edition = Mushaf SVG edition key), `location_categories`, `places` (city/country AR/EN, lat/lng, precision, category), `performers` (name AR/EN, bio, role, search letter, photo path, count).
- **Scripture/reference**: `quran_surahs` (114), `quran_ayahs` (6,236 with text, page, juz), `hadith_corpora`, `hadith_entries` (book/chapter/number, text AR/EN, reference, position).
- **Catalog**: `tracks` (slug, titles AR/EN, description, audio type, genre, place, performer links, maqamat/lyricists arrays, riwaya, recording date + precision, Quran/hadith refs, hadith book, version, status `DRAFT|READY|UNPUBLISHED|FAILED`, artwork path/mime/sha, original filename, file size, format, duration, bitrate, sample rate, channels, loudness/silence stats, content & acoustic fingerprints, master/HLS/waveform paths, error info, counters, search text, created_by/uploader), `track_performers`, `track_tags`, `track_quran_ayahs`, `track_hadith_entries`, `track_versions` (change log), `search_index` (FTS5 over tracks). Hadith book and chapter/number sets are nullable/optional for Hadith recordings.
- **Lyrics**: `lyrics` (per track, status `DRAFT|APPROVED`, source, generated/approved metadata), `lyric_segments` (`idx`, `start_ms`, `end_ms`, `text`, Quran `surah/ayah`, `chapter/hadith_number`, `confidence`, `source`).
- **Provenance**: `provenance_registry` (append-only per track version: content fingerprint, acoustic fingerprint, signed digest, signature, key id, full envelope JSON, kind), `download_copies` (user, track, version, fingerprint of private fields, status, filename, storage path, error).
- **Review/community**: `upload_requests` (file metadata, nullable `user_id` for guest submissions, `contact_email`, hashed guest `access_token_hash`, status, analysis snapshot & waveform path, rejection reason, resulting track), `corrections` + `correction_events`, `feedback`, `curated_sections` + `curated_section_items`, `favorites`, `playlists` + `playlist_items`, `ratings`, `comments`.
- **Engagement/ops**: `notifications`, `notification_outbox`, `listen_sessions`, `listening_events`, `recommendations`, `recommendation_runs`, `analytics_events`, `error_groups`, `audit_log`.

Conventions:
- IDs are short opaque hex/UUID-like strings (`a1f4b001`-style seed IDs or `new_id()`), timestamps are ISO-8601 UTC.
- JSON list columns (`maqamat`, `lyricists`, tags, refs) are serialized arrays; many-to-many relations also get normalized link tables for joins.
- Arabic search uses normalized forms in application code plus FTS5; slugs are Unicode Arabic-safe and unique.
- Free-text performer and place inputs (`performer_names`, `place_name`) on uploads, corrections and staff add/edit resolve by normalised name (find-or-create) into catalog rows before validation and signing.
- Public serializers expose only the leaf (most specific) genre name to non-staff clients; full `path_ar`/`path_en` is reserved for staff views. Tracks without uploaded artwork receive generated, info-rich JPEG default cover art before the master is signed: the cover replaces the former geometric ornament with a large transparent two-layer Tahbeer logo tinted with the cover palette, renders Arabic harakat as anchored mark glyphs above/below their base letters, positions the divider lower between title and performer/place, omits that divider when both performer and place are empty, and lowers the title slightly in that empty-metadata layout. Recording cards group secondary actions (favorite, playlist, rating, download, staff edit) in a 3-dot menu.
- Upload analysis stores `analysis_version: 2` with local Whisper transcript, conservative Quran/maqam suggestions and `mapped_tags` derived by audio-type root; startup migration `refresh_upload_analysis` recomputes older records (from quarantine or the processed master) without altering upload status/metadata. Analysis runs tag snapshot, waveform, content/acoustic fingerprints, Whisper text transcription (no word-timestamp alignment, since suggestions only need text) and maqam analysis concurrently; lyrics generation still requests full word timestamps. Track processing normalizes the master, then runs fingerprints, waveform, generated artwork and the three HLS renditions concurrently (the HLS variants are encoded in parallel), and only then signs the master and verifies its fingerprint.
- Auto-generated draft lyrics carry explicit sources (`quran_transcript_alignment`, `hadith_transcript_alignment`, `adhan_transcript_alignment`, `raw_transcription`); startup migration `refresh_auto_lyrics` regenerates old auto-generated DRAFT sources while leaving manual drafts and approved lyrics untouched.

---

## 6. Media lifecycle & storage

```
Upload (listener or staff direct/batch add)
   │ multipart stream → data/tmp → moved to storage/quarantine/<upload_id>/
   ▼
analyze_upload job
   │ ffprobe (format, duration, bitrate, sample rate, channels)
   │ validate container/extension, size/type limits
   │ waveform (720 buckets) + voice/breath intervals + F0 quarter-tone maqam suggestion
   │ snapshot existing tags + map conservatively by audio type (never auto-trusted)
   │ local Whisper transcription (Tarteel Quran model for recitations, general base otherwise)
   │ normalized Quran passage match → surah/ayah suggestions
   ▼
upload_requests.status = PENDING (staff queue)
   │ REVIEWER/ADMIN approves (maps/confirms metadata) or rejects (reason)
   ▼
track created (status DRAFT, version 1) + process_track job
   │ normalize master: decode, loudness normalize, encode standard format
   │   MP3 → libmp3lame (or compatible copy) · FLAC → flac · WAV → pcm_s16le
   │   OGG → libvorbis · M4A/MP4 → AAC · AAC → ADTS
   │ compute content fingerprint + acoustic fingerprint
   │ generate info-rich optimized JPEG cover (explicit Arabic shaping, BASIC layout) if none uploaded; write signed tags + envelope + trailer → storage/masters/<id>/master.<ext>
   │ generate 3 HLS renditions (64k/128k/192k AAC 44.1 kHz, 6 s segments) + master.m3u8
   │ save waveform to storage/public/waveforms/<id>.json
   │ register envelope in provenance_registry, status → READY
   ▼
publish/unpublish toggles public visibility (state changes, not signature changes unless
signed payload data changes — see §7.6)
```

Status machine for tracks: `DRAFT` → `READY` ↔ `UNPUBLISHED`, or `FAILED` (with error details; staff can retry via retag/process/reconcile). Public endpoints only expose `READY` tracks (staff routes see all). Deleting a track with `permanent=true` cleans master, HLS, waveform, artwork, registry rows, links, lyrics, downloads; normal deletion unpublishes/removes per staff tool semantics.

### Storage split
- **Quarantine** (`storage/quarantine/<upload_id>/`) — original upload + analysis artifacts; only staff routes with auth read it.
- **Masters** (`storage/masters/<track_id>/master.<ext>`) — normalized, tagged, signed master copy; never served directly. Streaming is served through public HLS or progressive API routes restricted to `READY` tracks.
- **Public derivatives** (`storage/public/...`) — HLS playlists/segments, waveform JSON, normalized artwork. Served only via `/api/media/...` (allowing validation and cache headers); not statically mounted.
- **Download copies** (`storage/downloads/<user_id>/...`) — per-user re-signed copy combining the public master with the user's private rating/comment snapshot and `publisher = user email`; cached by `(user, track, version, hash(rating, comment))`.
- **Evidence** (`storage/evidence/<correction_id>/`) — attachments to corrections, reachable only by the correction owner (while pending) or staff.

### HLS & waveform
- HLS variants: 64k / 128k / 192k AAC, 44.1 kHz stereo, VOD playlists, 6-second segments, master playlist with bandwidth and resolution-less audio variant metadata; a versioned cache-busting path is derived from track id/version in the URL and media routes set immutable caching where safe.
- Waveform JSON: `{duration, peaks:[...] or decimated min/max buckets, sample_rate}` with 720 buckets by default, computed from FFmpeg decoded PCM.

---

## 7. Provenance, tagging & verification

This section is the normative specification implemented in `backend/app/tagging.py` and `backend/app/routers/public.py::verify_audio_path`. It mirrors the field layout documented in the code comments ("metadata tag mapping") and is covered by the smoke test plus unit-style verification scenarios.

### 7.1 Signed metadata fields

The signed payload includes **only** these fields, in this exact order:

1. `title` (string)
2. `performers` (array)
3. `place` (string)
4. `location_category` (string)
5. `maqamat` (array)
6. `lyricists` (array)
7. `subtitle` (string)
8. `riwaya_conductor` (string)
9. `genre` (string)
10. `recording_date` (string, ISO date or year)
11. `synced_lyrics` (array of `{start_ms, text}`)
12. `track_number` (int — equals the track version; see §7.6)
13. `disc_number` (int — 1)
14. `compilation` (bool — always true for published masters)
15. `artwork` (SHA-256 hex of the embedded front cover bytes)
16. `publisher` (string — empty for masters; **user email** for personal download copies)
17. `content_fingerprint` (SHA-256 hex of decoded PCM)

Not signed: `track_id` (carried in the envelope and as a tag), `private_rating`, `private_comment`, `location_link`, `copyright`, container/technical metadata, file name. Private fields are intentionally outside the signed payload so that per-user copies can be generated without rewriting the public master's signature; the copy gets its own signature over its own payload.

### 7.2 Payload serialization

- Strings are Unicode **NFC**, `\r`/`\n` replaced with a single space; missing/null becomes the empty string.
- Array fields join normalized items with **U+001F** (unit separator); empty arrays become `""`.
- `synced_lyrics` entries serialize as `"{startMilliseconds}:{text}"` with start time rounded **half-up** to whole milliseconds (consistent with the SYLT writer), joined with **U+001E** (record separator).
- Booleans serialize as `"1"` or `""`. `track_number`/`disc_number` serialize as decimal integers (default 1).
- The payload is UTF-8 text:

```
TAHBEER-EMBEDDED-PAYLOAD-V1
title=…
performers=…
…
content_fingerprint=…
```

joined by `\n` (no trailing newline). `payload_digest = SHA-256(payload)` (hex). Newly signed files always use `TAHBEER-EMBEDDED-PAYLOAD-V1`; masters signed before the 2026-12 terminology update carry a legacy v1 header that verification accepts only when the stored payload digest matches that header.

### 7.3 Exact tag mapping by container

| Metadata field      | ID3v2.4 (MP3, WAV ID3 chunk, raw AAC)                  | Vorbis comments (FLAC / OGG)                                                                                  | MP4/M4A atoms                                   |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| title               | `TIT2`                                                 | `TITLE`                                                                                                       | `©nam`                                          |
| performers          | `TPE1` (multi-value)                                   | `ARTIST`                                                                                                      | `©ART`                                          |
| place               | `TALB`                                                 | `ALBUM`                                                                                                       | `©alb`                                          |
| location_category   | `TPE2`                                                 | `ALBUMARTIST`                                                                                                 | `aART`                                          |
| maqamat             | `TCOM` (multi-value)                                   | `COMPOSER`                                                                                                    | `©wrt`                                          |
| lyricists           | `TEXT` (multi-value)                                   | `LYRICIST`                                                                                                    | `----:com.tahbeer.metadata:LYRICIST`            |
| subtitle            | `TIT3`                                                 | `SUBTITLE`                                                                                                    | `----:com.tahbeer.metadata:SUBTITLE`            |
| riwaya_conductor    | `TPE3`                                                 | `CONDUCTOR`                                                                                                   | `----:com.tahbeer.metadata:CONDUCTOR`           |
| genre               | `TCON`                                                 | `GENRE`                                                                                                       | `©gen`                                          |
| recording_date      | `TDRC`                                                 | `DATE`                                                                                                        | `©day`                                          |
| synced_lyrics       | `SYLT` (lang `ara`, format 2 = ms, type 1 = lyrics)    | `SYNCEDLYRICS` (`ms:text`, `\x1e` between entries; stored with newlines for tag friendliness and parsed back) | `----:com.tahbeer.metadata:SYNCEDLYRICS`        |
| track_number        | `TRCK`                                                 | `TRACKNUMBER`                                                                                                 | `trkn`                                          |
| disc_number         | `TPOS`                                                 | `DISCNUMBER`                                                                                                  | `disk`                                          |
| compilation         | `TCMP` (`1` or empty)                                  | `COMPILATION` (`1` or omitted)                                                                                | `cpil`                                          |
| artwork             | `APIC` (picture type 3 = front cover)                  | `METADATA_BLOCK_PICTURE` (OGG) / FLAC `PICTURE` block type 3                                                  | `covr` (PNG/JPEG detected from bytes)           |
| publisher           | `TPUB`                                                 | `PUBLISHER`                                                                                                   | `----:com.tahbeer.metadata:PUBLISHER`           |
| private_rating      | `POPM` (rating 1–5 in the byte field; 0 never written) | `RATING`                                                                                                      | `rtng`                                          |
| private_comment     | `COMM` (lang `ara`, empty description)                 | `COMMENT`                                                                                                     | `©cmt`                                          |
| location_link       | `TXXX:TAHBEER_LOCATION_LINK`                           | `TAHBEER_LOCATION_LINK`                                                                                       | `----:com.tahbeer.metadata:LOCATION_LINK`       |
| track_id            | `TXXX:TAHBEER_TRACK_ID`                                | `TAHBEER_TRACK_ID`                                                                                            | `----:com.tahbeer.metadata:TRACK_ID`            |
| content_fingerprint | `TXXX:TAHBEER_CONTENT_FINGERPRINT`                     | `TAHBEER_CONTENT_FINGERPRINT`                                                                                 | `----:com.tahbeer.metadata:CONTENT_FINGERPRINT` |
| copyright           | `TCOP` = `Tahbeer`                                     | `COPYRIGHT` = `Tahbeer`                                                                                       | `cprt` = `Tahbeer`                              |

Notes:
- ID3v2.4 is mandatory for ID3-bearing containers. WAV uses a RIFF `ID3 ` chunk written through mutagen's WAVE tags (v2.4). Raw AAC/ADTS has a leading ID3v2.4 tag prepended before ADTS frames.
- MP4 free-form atoms use the `----:com.tahbeer.metadata:` mean/name prefix (mutagen `MP4FreeForm`), all values UTF-8.
- Tag readers are intentionally independent of our writer: embedded metadata fields are read back from the container itself and compared against the signed payload. Unknown/extra third-party tags are ignored.

### 7.4 Private provenance envelope (per container)

The envelope is a compact, key-sorted UTF-8 JSON object:

```json
{
  "magic": "TAHBEER-PROVENANCE",
  "envelope_version": 1,
  "key_id": "ed25519-<first 16 hex of SHA-256(public_key)>",
  "algorithm": "Ed25519",
  "payload_digest": "<sha256 hex of signed payload>",
  "signature": "<base64 Ed25519 signature over the signed payload bytes>",
  "track_id": "<track id>",
  "track_version": 3,
  "content_fingerprint": "<sha256 hex>"
}
```

| Container | Private location | Format |
|---|---|---|
| MP3 / WAV-ID3 / AAC-ID3 | ID3 `PRIV` frame, owner `com.tahbeer.provenance` | frame data = envelope JSON UTF-8 |
| FLAC | `APPLICATION` metadata block, id `THBR` | `THBR` + envelope JSON |
| OGG Vorbis | Vorbis comment `TAHBEER_PROVENANCE` | envelope JSON |
| MP4 / M4A | top-level `uuid` box, UUID = `uuid5(NAMESPACE_URL, "https://tahbeer.ghawadi.com/provenance")` | `TAHBEER-PROVENANCE\0` + envelope JSON |
| WAV | RIFF chunk id `tahb`, payload magic `tahbeer\0` + envelope JSON; **fallback read**: iXML chunk containing `<TAHBEER_PROVENANCE>…</TAHBEER_PROVENANCE>` (base64 or raw JSON) | appended after the ID3 chunk; RIFF size updated; odd-length pad byte respected |

### 7.5 Trailing provenance record

Every written master/copy also ends with an appended trailer after the audio data:

```
<envelope JSON UTF-8><uint32 big-endian length of JSON><ASCII magic "TBPR1">
```

9-byte footer. On read, if the file ends with `TBPR1`, the 4 bytes before it give the JSON length (bounded to 2 MiB); the JSON must parse and have `magic == "TAHBEER-PROVENANCE"`. The trailer is stripped before tag rewriting and before content fingerprinting does any container-level work (fingerprinting decodes only audio via FFmpeg). Both the private container envelope and the trailer envelope are expected to be identical; a mismatch is reported as `envelope_mismatch`.

### 7.6 Signing, registry and versioning

- **Key management**: Ed25519 key pair generated on first use into `<data>/keys/signing_key.pem` (PKCS#8, mode 0600) unless `TAHBEER_SIGNING_KEY_PEM` is provided. `key_id` is `ed25519-` + first 16 hex chars of SHA-256 over the raw 32-byte public key. Public key info is exposed at `GET /api/verify/public-key` (`algorithm`, `key_id`, base64/hex key, `SHA256:…` fingerprint, envelope magic/version).
- **Signing**: Ed25519 signature over the signed payload bytes (not over the digest). `payload_digest` is stored alongside for fast comparison and transparency.
- **Fingerprints**:
  - *Content*: SHA-256 over FFmpeg-decoded PCM (`-f s16le -ac 1 -ar 16000`), i.e. robust to tag changes, container rewrapping and metadata edits, sensitive to audio edits.
  - *Acoustic*: Chromaprint (`fpcalc`) when installed; otherwise a deterministic spectral fallback; used for cross-encoding identification when content hash differs.
- **Registry**: every signed master version inserts a `provenance_registry` row (`track_id, track_version, content_fingerprint, acoustic_fingerprint, signed_digest, signature, key_id, envelope_json, kind='master'`). The registry is append-only; `track_version` equals the signed `track_number` in the payload.
- **When does the version increment?** `finalize_signed_change` compares the signed payload before and after a change *at the current version*:
  - If anything in the signed payload changed (title, performers, place, category, maqamat, lyricists, subtitle, conductor, genre, date, approved lyrics, artwork bytes, content fingerprint, `compilation`) → `version += 1`; the master is re-written with `track_number = version`, re-signed, a new registry row is appended, a `track_versions` row records the change kind/summary/actor, and all cached download copies for the track are invalidated.
  - If nothing signed changed (e.g. explicit retag, description/private-only edits, publish/unpublish state toggles) → **no version bump**; an explicit retag rewrites tags/signature without incrementing and without changing the signed payload.
  - Approving lyrics that carry Quran/hadith/aligned text changes `synced_lyrics` in the payload and therefore bumps the version. Unpublishing lyrics changes signed data back (bumps again on next sign) — every state of the master that is published has a consistent version and registry entry.
  - WAV writes ID3 without `PRIV` and relies on the `tahb` chunk + trailer for envelopes; all other containers carry the private envelope inside the container as well.

### 7.7 Verification algorithm & verdicts

Input file → `probe_audio` → `read_tags_and_provenance` (reads embedded metadata fields, private envelopes, trailer) → compute content fingerprint (and acoustic when available) → lookup `provenance_registry` by content fingerprint (and acoustic) → evaluate:

1. Collect envelope candidates from private container metadata and the trailer. If a container declares an envelope but it is malformed → `tampered` / `invalid_envelope`. If multiple readable envelopes differ → `tampered` / `envelope_mismatch`.
2. If an envelope exists:
   - Structural check (magic, required keys, version, algorithm, key_id) → `invalid_envelope`, `unsupported_envelope_version`, `unsupported_algorithm`, `unknown_key`.
   - Recompute the signed payload from the **physically embedded tags**; compare digest → `altered_embedded_field` and verify the Ed25519 signature → `invalid_signature`.
   - Compare envelope `content_fingerprint` to computed content fingerprint → `altered_audio_payload`.
   - Require content fingerprint registered:
     - No content match but acoustic match exists → `tampered` / `altered_audio_payload`; no match at all → `tampered` / `unregistered_content`.
     - Master copies (`publisher == ""`): require registry row matching `track_id`, `track_version`, `signed_digest` and `key_id` → otherwise `registry_mismatch`.
     - Download copies (`publisher != ""`): their payload includes the user's private fields so the signed digest differs from the master registry row; accept when content fingerprint + `track_id` + `track_version` match a registered master. Also require embedded `TXXX:TAHBEER_TRACK_ID` (if present) to equal envelope `track_id`.
   - Success → `authentic`.
3. If no envelope exists anywhere:
   - If content or acoustic fingerprint matches a registered master → `tampered` / `stripped_provenance` (someone removed provenance from an authentic recording).
   - Otherwise → `not_tahbeer`.

Copyright (`TCOP`/`COPYRIGHT`/`cprt`) is reported but **never** used in the verdict; spoofing a `Tahbeer` copyright on unrelated audio remains `not_tahbeer`. Verification runs on a temp copy with a size limit and returns embedded fields (including private rating/comment as physically read), envelope summary, computed fingerprints, registry match details, reason text in Arabic and English, and the public key info.

---

## 8. Lyrics workflow

States: `DRAFT` → `APPROVED` (public) ↔ `DRAFT` (unpublished); deleted when removed. Public lyrics endpoint returns only `APPROVED`.

- **Segments**: `{idx, start_ms, end_ms, text, surah?, ayah?, chapter?, hadith_number?, confidence?, source}`. Validation enforces ordering, non-overlap handling (as designed in `validate_segments`), duration bounds when known, text length, and allowed reference fields.
- **Approved lyrics are locked** for direct editing; staff must unpublish (moves to `DRAFT`) or use the explicit workflow. Computers refuse automatic regeneration over an `APPROVED` row (409) — the editorial team always approves.
- **Generation** (`generate-lyrics` job): probes the master, extracts voiced/breath intervals, runs local faster-whisper transcription with word timestamps (Quran-tuned Tarteel model for recitations, multilingual Whisper-base for other content), then aligns standard text to recognized words:
  - Recitations → normalized full-corpus passage matching (`quran_match.py`) detects the recited surah/ayah passage from the transcript (works for partial surahs and ignores spoken basmala); Uthmani ayah text is aligned to word timestamps (source `quran_transcript_alignment`). Declared `quran_refs` are the fallback, and the old breath-interval alignment remains the last resort (`quran_breath_alignment`).
  - Hadith tracks → corpus entries aligned to transcript timestamps (`hadith_transcript_alignment`) with breath fallback (`hadith_corpus_alignment`).
  - Adhan → standard phrases aligned to transcript words (`adhan_transcript_alignment`) with fallback (`adhan_phrases`).
  - Other content → timestamped Whisper transcript segments (`raw_transcription`).
  - Seed lyrics are written as curated drafts/sources (`quran_ayah_timing`, `hadith_text_alignment`, `planned_lines`).
  - Low-confidence unmatched units are dropped instead of being shown at invented timestamps; sparse word gaps are interpolated between verified anchors.
- **Mushaf integration**: approved segments carrying `surah`/`ayah` power per-ayah recitation lookup and "play from this ayah" timestamps; the Mushaf page overlays ayah polygons on quran.ws SVG pages and highlights the selected ayah, listing recitations whose timings cover it.
- **Player sync**: approved lyrics are fetched per track; the active line is chosen from the player's `currentTime` (binary search over sorted starts) and rendered in the expanded player; clicking a line seeks. The staff lyrics editor highlights the active section during playback and auto-scrolls the sections list as playback advances.

---

## 9. Discovery: search, recommendations, trending

- **Search** (`/api/tracks?q=…`): SQLite FTS5 (`search_index`) over normalized titles, performers, place, genre, tags, lyrics text, etc.; combined with structured filters (audio type, genre subtree, performer, maqam, riwaya, surah, place, duration bucket, min rating, featured/with lyrics/verified). Sorting: newest, title, performer, duration, plays, rating, recording date; explicit order. `search/rebuild` reindexes.
- **Facets** (`/api/options`, `/api/config`, `/api/taxonomy`): counts and filter options computed from READY/public data; browse UI keeps state in URL and localStorage ("remembered filters") and supports bulk selecting tracks for playlists.
- **Recommendations** (`discovery.py`): per-user (signed-in) or per-visitor (HMAC-pseudonymous key) candidate generation scoring on content similarity (genre/maqam/place/performer overlap), personal affinity (listens, favorites, ratings, skips), popularity and freshness, with deterministic reason keys (`reason_code`) and Arabic/English explanation templates. Cold-start visitors get niche/curated picks. Recomputed lazily/scheduled (`rebuild_recommendations` job, default every 30 min) and via staff `POST /api/staff/recommendations/rebuild`; settings stored in `system_settings` and editable by admins. `/api/recommendations/next?exclude=` powers "auto-suggest after queue".
- **Trending**: `compute_trending_scores` weights recent listens (sessions with thresholds, not raw pageviews), favorites, ratings, completion ratio and recency decay; rebuild every 10 min; surfaced on Home and in recommendations; staff can trigger rebuild.
- **Telemetry**:
  - `POST /api/telemetry/listen` records listen sessions/events (pseudonymous user/visitor, track, position/duration thresholds) — counts a play once the threshold is reached (player flushes every 10 s).
  - `POST /api/analytics/events` ingests first-party pageviews/events (no third-party scripts, no cookies from third parties).
  - `POST /api/errors/report` accepts client error reports, grouped/deduplicated in `error_groups`; staff can resolve/delete.
- **Analytics dashboards** aggregate over `analytics_events` and `listening_events` for 7/30/90-day windows: plays, listeners, signups, top tracks, genres, cities, retention-ready tables, CSV export.

---

## 10. Community & review workflows

- **Uploads**: anyone — signed-in listener or guest without an account — submits a file + optional metadata (performers and place accept free-text entries resolved find-or-create); upload analysis is asynchronous; statuses `PENDING → APPROVED | REJECTED`, with rejection reason visible to the uploader. Signed-in uploads belong to `user_id`; guest uploads store an optional `contact_email` and a hashed access token returned once to the browser, and are labeled as guest in staff queues (email is shown only to staff). Approval creates a track, runs the pipeline and returns staff directly to the Tracks list; account holders get in-app/outbox notifications while guests with a contact email receive an outbox email. Upload rate limits are per IP (24/h).
- **Staff direct-add / batch-add**: direct-add and batch-add are available to reviewers and admins. Batch-add reads embedded tags; genre and maqamat must match approved values, while non-existing performers and places are auto-created (find-or-create), and a `TPE2` / `ALBUMARTIST` / `aART` location category (per §7.3) is resolved or auto-created and attached to the track (and to a newly created place) instead of ever being treated as a performer. For recitations both `riwaya` and `quran_refs` are optional: an omitted/empty riwaya defaults to `hafs`, and missing surah/ayah sets (or an absent subtitle tag in batch-add) are stored empty (`quran_refs = []`) instead of rejecting the file; if a subtitle tag is present it must still parse. For Hadith recordings the book and chapter/number sets are optional in every form and in batch-add; if a book is supplied in a batch it must still exist in an enabled corpus and supplied chapter/number tags must parse/validate, while missing values are stored empty. Lyrics stay disabled for batches. ADMIN accounts are exempt from batch-add file-count limits (no 50-file cap), route/global rate limits and total request-body limits, and the admin UI chunks large selections sequentially so there is no practical time cap; REVIEWER accounts keep the 50-file cap and standard rate limits.
- **Staff tables (column filters & select-all-matching)**: every staff list table (tracks, uploads, performers, places, users, audit, recommendation runs, outbox) uses `StaffResizableTable` from `StaffTable.tsx` for draggable column widths (RTL/LTR aware, persisted per table in localStorage, double-click a boundary to reset) and has a per-column filter row rendered by `StaffTable.tsx` (`ColumnFilterRow`), hidden by default behind `TableFilterToggle` (page-level search/filter controls collapse with it; the toggle shows the active-filter count and a clear action). Enumerated fields use `<select>` options (tracks: status/genre_id/performer_id; uploads: uploader/format/analysis/status; performers: role/letter; places: country/city/category/precision; users: role/locale/email state; audit: actor/action/entity type; runs: status; outbox: channel/status) while free text, numeric expressions and dates remain text inputs. Text filters are Arabic-normalised, multi-term substring matches (diacritics and alef variants folded, digits westernised; the `norm_text` SQLite function registered in `db.connect` applies the same normalisation inside queries). Numeric filters accept `n`, `>n`, `>=n`, `<n`, `<=n`, `=n`, ranges `a-b`/`a..b` and duration tokens `m:ss`/`h:mm:ss`; date filters accept `YYYY-MM-DD`, `>=`/`<=`/`>`/`<` prefixes, `a..b` ranges and `YYYY-MM`/`YYYY` prefixes (the frontend converts local day boundaries to ISO instants for the server). Unparseable input is ignored (shown with a danger outline) so partially typed filters never break a request. Server-paginated endpoints (`GET /api/staff/tracks`, `/uploads`, `/users`, `/audit`, `/outbox`) implement the filters in SQL through `backend/app/table_filters.py`; `GET /api/staff/outbox` is the paginated, filterable outbox listing used by the Settings page. Each server list endpoint returns every matching row ID when `include_ids=1` is passed, which powers the "Select all N matching results" action in the bulk bar (selection spans pages and is kept across pagination/sorting, cleared when filters change). Bulk actions send IDs in chunks matching the endpoints' per-request caps (100 for tracks/uploads, 200 for performers/places/users/outbox) and merge the per-chunk results; the audit copy action uses `all=1` to fetch every matching row when the selection spans pages. Client-side tables (performers, places, recommendation runs) filter and select all matching loaded rows directly.
- **Bulk metadata editing**: the shared bulk editor (used from the staff tracks table and public browse staff selection mode) covers the same metadata contract as the single-track editor and public track page: title, genre, place, location category, performers (add/remove), recording date (including clearing), maqamat (add/remove), lyricists, riwaya, Quran surah/ayah sets, Hadith book/chapter sets, custom tags and artwork URL/removal. Type-specific fields are applied only to matching audio-type roots; each affected track is validated/resolved per track inside its own savepoint and re-signed once for the combined metadata/artwork change.
- **Corrections**: anyone (signed-in or with contact email) can propose metadata fixes on a track, limited to title, audio type, performer, recording place and recording date (performers/places accept free text), with a rationale and optional evidence/contact. Statuses `PENDING → APPROVED | REJECTED`. Evidence is private: only the owner (with their access token/session while pending) and staff can fetch it; others get 404. Every transition is recorded in `correction_events` and audited; approving may be used by staff as a signal when editing the track.
- **Feedback**: general platform feedback with optional contact; admins respond, status changes (`OPEN → RESPONDED/CLOSED` or similar), response delivered to submitter notifications/outbox; the submitter sees responses in "my feedback".
- **Ratings & comments**: signed-in listeners set 1–5 rating and one private comment per track; aggregates (count/average) feed browsing and recommendations; private values are copied into per-user download copies, not the master.
- **Notifications**: in-app rows plus `notification_outbox` rows for email/SMS. Delivery job (`deliver_outbox`, scheduled every 15s, 2 attempts) sends via SMTP/SMS webhook/email-to-SMS when configured, otherwise marks `SKIPPED` in log mode. Auth emails (verification/reset/invites) follow the same mode; in non-production or explicit `TAHBEER_EXPOSE_AUTH_LINKS` (without SMTP), the link is returned in the API response and surfaced by the UI.
- **Curated sections**: admin-defined sections (`editors_picks`, `seasonal`, etc.) with bilingual names/descriptions, active window (`starts_at`/`ends_at`), ordering and up to 12 ordered track items; Home renders active sections with countdown/seasonal styling.

---

## 11. Jobs, reliability & retention

- **Durable queue**: `jobs(id, type, payload_json, status QUEUED|RUNNING|DONE|FAILED, attempts, max_attempts, run_at, locked_at, error, timestamps)`. The worker pool runs in the app's lifespan as `TAHBEER_WORKER_CONCURRENCY` threads (single process, default 3). Each claim runs inside `BEGIN IMMEDIATE`, selects the next due `QUEUED` job and atomically updates it to `RUNNING` with a `WHERE status='QUEUED'` guard so a job is only handed to one thread. Heartbeats report all active jobs; shutdown stops claiming and waits for active jobs to finish. Orphaned `RUNNING` jobs are recovered on startup. Jobs targeting the same upload or track share keyed resource locks (so e.g. upload analysis and processing never race on quarantine files), while independent items run concurrently. Whisper and FFmpeg concurrency are separately bounded by `TAHBEER_WHISPER_WORKERS` and `TAHBEER_FFMPEG_CONCURRENCY` semaphores to avoid CPU/RAM oversubscription.
- **Job types**: `analyze_upload` (with downloads of remote artwork), `process_track`, `generate_lyrics`, `build_download`, `deliver_outbox`, `rebuild_recommendations`, `rebuild_trending`, `retention_cleanup`, `reconcile_media`, `rebuild_search`, `retag_all`, `refresh_default_artwork` (one-off corrected JPEG cover regeneration and re-signing while skipping custom artwork), `refresh_upload_analysis` (v2 reanalysis of older uploads), `refresh_auto_lyrics` (v2 regeneration of old auto-generated DRAFT lyrics). Periodic schedulers enqueue deduped maintenance jobs at startup and on intervals.
- **Retries**: each job has `max_attempts`; failures store a sanitized error and set `FAILED`; staff dashboard/jobs endpoint exposes status. Track-level pipeline failures mark the track `FAILED` with error info instead of leaving partial `READY`.
- **Startup**: DB schema init (idempotent), settings init, key load, seeding (reference data, accounts, demo optional), job recovery, worker start, periodic enqueue. Graceful shutdown stops the worker and closes DB connections.
- **Health & readiness**: `/api/health` liveness; `/api/ready` checks DB read/write, storage writable, FFmpeg/FFprobe presence, worker heartbeat age, signing key availability, returning 503 when a required check fails.
- **Media reconciliation**: checks READY tracks for existing master/HLS/waveform and requeues/repairs missing ones (or marks them appropriately).
- **Retention**: admin-triggered or scheduled cleanup removes stale completed jobs, expired sessions/auth tokens, old temp/quarantine leftovers, expired download copies/links and other time-bounded records according to settings; audited.

---

## 12. Security, privacy & abuse resistance

- **Passwords**: Argon2id (`t=3, m=65536 KiB, p=4`, 32-byte hash, 16-byte salt); strength validation (length + character classes, reject common patterns); constant-cost dummy verification for unknown emails.
- **Sessions**: random 256-bit tokens, stored only as SHA-256 hashes; separate cookies `tahbeer_session` (public, 30 days) and `tahbeer_staff_session` (staff, 7 days), `HttpOnly`, `SameSite=Lax`, `Secure` (production), optional `Domain`. Sliding renewal; revocation per user/session on password change/reset, role change, self-delete, admin action.
- **CSRF/origin**: state-changing requests from a browser with an `Origin` header must match `TAHBEER_CORS_ORIGINS`; credential-less cross-site requests blocked via `Sec-Fetch-Site: cross-site`; CORS credentials enabled only for allowed origins. `SameSite=Lax` cookies are a second layer.
- **Rate limiting**: per-route sliding-window limits per client IP (identified via proxy-aware `X-Forwarded-For` handling) plus global per-IP cap; responses include `Retry-After`. Limits listed in README.
- **Headers**: strict CSP (default-src self; scripts self; styles self + unsafe-inline for runtime style attributes; images self/data/quran.ws/OSM tile hosts; media self/blob; connect self; frame-ancestors none; object-src none; base-uri self), HSTS in production, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, no-store on sensitive API responses.
- **Uploads**: size and type limits, file parsing via FFprobe, quarantine, no execution, no path traversal (generated storage ids/filenames), artwork decoded and re-encoded/validated with Pillow, remote artwork fetch enforces SSRF protection (scheme http/https only, DNS resolution + private/loopback/link-local/multicast blocking, redirect limits, content-length & decoded-size caps).
- **Downloads**: signed short-TTL tokens (HMAC-SHA256, purpose-bound, 15 min default) via `/api/downloads/file/{token}`; copy creation requires an authenticated owner; files served with private no-store caching.
- **Tokens**: email verification (24 h), password reset (30 min), correction access token bound to purpose — HMAC-signed, single-use rows in `auth_tokens` with hash storage.
- **Privacy**: analytics uses HMAC-pseudonymised user and visitor ids, never raw IPs in analytics tables; listen events store only what is needed for counting; emails sent only when configured; error stacks stored for staff, sanitized in API responses; telemetry endpoints rate-limited and body-limited.
- **Audit**: privileged actions (auth events, staff login, upload decisions, track edits/publish/unpublish/delete/retag, lyrics changes, taxonomy/users/settings, corrections/feedback decisions, maintenance) are recorded in `audit_log` with actor, action, entity, summary and IP hash; staff can filter/view.

---

## 13. SEO & indexing

- **Production** (`TAHBEER_ENV=production`): `robots.txt` allows public pages, disallows `/api/`, `/*/staff`, locale utility pages (settings, notifications, library, upload, my-uploads) and points to `/sitemap.xml`. Sitemap lists both locales for static public pages, READY tracks (slug URLs) and performers. `/api/*` and any `/*/staff*` response also carries `X-Robots-Tag: noindex, nofollow`.
- **Any other environment**: `robots.txt` is `Disallow: /`, and every response gets `X-Robots-Tag: noindex, nofollow`.
- The SPA shell's head (`<html lang/dir>`, `<title>`, meta description) is localized server-side for `/en` routes before hydration, so crawlers and first paint see English metadata; the client keeps title/description in sync per locale and sets track-specific titles. The static `index.html` carries the Arabic defaults and links the PWA manifest (Arabic/RTL) and `/theme-init.js` to prevent theme flash.
- Trailing-slash-free SPA fallback serves static root files (favicon, logo SVGs, PWA icons, theme-init) and returns 404 for unknown API paths with JSON error shape.

---

## 14. Frontend architecture notes

- **State**: no external state library; contexts for auth (public + staff), theme, toasts, i18n, player. API access through a typed `get/post/put/patch/del` wrapper that throws `ApiError` and maps 401 to re-auth prompts where appropriate.
- **RTL-sensitive controls**: binary switches (`role="switch"`) isolate the knob track with `dir="ltr"` so checked/unchecked geometry stays consistent in RTL; the recommendations page binds each switch to its persisted setting.
- **Player**: one shared `<audio data-tahbeer-player>` element created in context; HLS sources attach hls.js when supported and MSE exists, falling back to progressive stream URL from the API (e.g. `/api/media/...` / HLS master). On errors it tries recovery/fallback and reports to toasts + error telemetry. Media Session metadata (title, artist, artwork, album) and handlers (play/pause/seek/next/prev) are kept in sync. Listening sessions flush at 10-second intervals and on pause/end; queue end triggers `/api/recommendations/next`.
- **Accessibility**: landmarks, skip-friendly structure, focus-visible outlines, keyboard-accessible controls, `aria-label`s bilingual, reduced-motion media query, contrast-checked palettes, semantic buttons/links, title attributes on icon-only controls.
- **Performance**: route-level code splitting where helpful (large libs such as Leaflet/Recharts live in route modules), lazy images/artwork, HLS adaptive playback, small waveform JSON, immutable cache headers for media/assets, font subset files bundled locally (no third-party font requests, compatible with strict CSP).
- **Typography & brand**: **Alexandria** for display headings in both locales (distinct from IBM Plex Sans Arabic + Inter body), **Amiri Quran** (`@fontsource/amiri-quran`, `.font-quran`) for Quran text; colored theme-aware `Logo` (mihrab arch + sound-wave mark) with a tight viewBox and regenerated PWA icons; the public footer credits the Tahbeer website to غوادي / Ghawadi with a link to ghawadi.com.
- **Reference display**: `QuranRefs.tsx` formats refs everywhere as localized chips (e.g. «سورة النمل • الآيات 76–93», full-surah chips, numbered ayah ranges), surahs are always named; track hero shows performer and a clickable place line that deep-links to `/map?place=<id>` (the map page filters to that place, highlights its marker, fits/zooms to it and opens its popup, with a selected-place banner and clear action); recording version numbers are hidden from public users and only shown in staff view/console; maqam chips show bare names. Upload/staff genre selectors list all genres flat (including base types), the place input supports explicit new-place entry and Enter without submitting the form, and the staff direct-add form shows a local audio preview player once a file is selected or dropped.
- **Error handling**: React error boundary with bilingual fallback and retry; global `unhandledrejection`/`error` reporting to `/api/errors/report`; toast feedback for user actions; explicit empty states for every list.

---

## 15. Seed data & test strategy

- Seeding is idempotent (guarded by `system_settings` flags such as `seed_demo_done` and existence checks per domain) and runs at startup when needed. Reference data (surahs/ayahs from `seed_assets/quran-uthmani.json`, taxonomy, performers, places, hadith corpus, curated sections, demo users) is always created; the 18-track demo catalog is created only if `TAHBEER_SEED_DEMO` is enabled and `seed_assets/manifest.json` exists. Demo audio assets are copied to `storage/seed/` as quarantine sources and processed asynchronously like real uploads, with seeded approved lyrics and registry entries; tracks without uploaded artwork receive generated covers naming type/title/performer/place before signing. Startup content migrations are idempotent (including seasonal section naming, upserting the full 20-riwaya list, corrected generated artwork with the Tahbeer logo/harakat/layout refresh via `default_artwork_v3_done`, v2 upload analysis and regeneration of old auto-generated lyric drafts).
- `tools/smoke_test.py` validates the contract end to end against a running server on a fresh data directory, including negative verification cases (tampered tag, stripped provenance, unrelated audio, spoofed copyright), role restrictions, moderation flows and privacy boundaries. Static checks: Python compilation of the backend and `tsc --noEmit` + `vite build` for the frontend.

---

## 16. Known boundaries & trade-offs

- SQLite + a single in-process worker pool is deliberate for a free, single-node deployment; scaling out across processes requires moving jobs to an external queue and replacing the process-local rate limiter and resource locks.
- Mushaf page SVGs depend on the free quran.ws CDN at read time; if unavailable, the UI shows a bilingual fallback while ayah text/recitations from the local database remain usable.
- **Speech analysis**: the Tarteel Quran Whisper model is tuned for Quran recitation and is used for recitation tracks; multilingual Whisper-base handles other content (nasheeds, dua, adhan) approximately. Maqam suggestions are advisory from estimated vocal F0 contours over quarter-tone templates and can be ambiguous on short or heavily echoed clips, so editorial review is required. Generated lyrics are **drafts** until approved. The ADTS/AAC/MP4/FLAC/OGG/WAV tag paths are covered by engine-level tests and the writer/reader symmetry; the demo catalog masters are MP3 (the dominant distribution format) while the tagging engine supports all listed containers.
- Acoustic fingerprinting falls back to a spectral heuristic when `fpcalc` is not installed in the runtime image; content fingerprints (SHA-256 of decoded PCM) are always exact.
