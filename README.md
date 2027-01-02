# تحبير · Tahbeer

**An Arabic-first, fully bilingual (AR/EN) library for curated Islamic vocal audio** — Quran recitations, nasheeds, huda, adhan, duaa and hadith recordings — with editorial review by the curation team, signed embedded provenance, synced lyrics, a Mushaf reader, hadith browser, maps, timelines and a complete staff console.

> **تحبير** صوتٌ يُروى بإسناد، ومكتبةٌ تُنتقى بعناية.
> Every published audio file carries a container-native signed metadata payload, an Ed25519 provenance envelope, a trailing provenance record and content/acoustic fingerprints — verifiable by anyone, with no account required.

Everything in this repository runs on **free, self-hosted or open tooling**. No paid SaaS, paid APIs, paid maps, paid fonts, paid speech recognition or paid infrastructure is required.

- [DESIGN.md](DESIGN.md) — product and technical architecture: data model, media pipeline, exact tag mapping, provenance & verification, workflows, security and SEO.
- [STYLE.md](STYLE.md) — visual design system: brand, tokens, typography, RTL rules, components, motion and bilingual copy conventions.

---

## Highlights

### Public library (Arabic-first RTL, full English mirror)
- **Locale-prefixed routes** (`/ar/...`, `/en/...`) with `<html lang dir>`, logical CSS properties and Western digits `0-9` everywhere (dates and Latin/count formatting use `nu-latn`; no Arabic-Indic digits). The footer links the Tahbeer website credit to **[غوادي / Ghawadi](https://ghawadi.com)**
- **Home** with curated/seasonal sections, latest tracks, popular performers and discovery entry points.
- **Browse & search** with SQLite FTS5, genre hierarchy, performers, maqamat, riwayat, surahs, places, duration, rating, sort/order and remembered/URL-synced filters; card and list views.
- **Persistent audio player** with HLS (via hls.js, three renditions: 64k / 128k / 192k AAC) and progressive fallback, waveform display, speed control, queue, Media Session integration, auto-suggestions after a queue ends, and **synced lyrics** that follow playback.
- **Mushaf** — vector Quran pages (114 surahs, 6,236 ayahs, Uthmani script) with ayah hit-regions, per-ayah text, riwaya filtering and "play recitation from this ayah" using lyric timings.
- **Hadith browser** — cascading book → chapter → hadith navigation tied to audio recordings.
- **Discovery** — performer profiles, map with clustered places (clickable recording place deep-links to `/map?place=…`, filtered to that place with its marker selected and popup opened), timeline with zoom and grouping.
- **Track page** — Quran/Amiri Quran text, friendly Quran reference chips, clickable recording place to the map, and recording version numbers hidden from public users (visible only in staff view).
- **Library** — favorites, playlists (create, rename, reorder, delete), bulk actions, personal ratings (1–5) and private comments.
- **Uploads** — anyone, including guests without an account, can upload recitations; staff review each one; uploaders follow status and rejection reasons (account holders from their account, guests via a browser-saved access token and optional contact email).
- **Provenance verification** — upload any Tahbeer file to check its signature, embedded metadata, registry match, fingerprints and verdict.
- **Community** — feedback, corrections with optional evidence, notifications (in-app + email/SMS outbox).
- **Accounts** — register, login, email verification, password reset, profile/preferences, locale, theme, playback speed, data export-friendly settings, account self-delete, optional Google OAuth.
- **Verify page**, download copies with per-user private tags, and **signed metadata** embedded into every copy.

### Staff console (`/{locale}/staff`)
Role-based access: `REGISTERED` (listener), `REVIEWER`, `ADMIN`.

- Dashboard, job queue with status/retry visibility.
- Upload review queue with audio stream, waveform, artwork, analysis snapshot and structured approve/reject with reason.
- Tracks management: edit metadata, artwork (upload or remote fetch with SSRF protection), publish/unpublish, retag, regenerate lyrics, permanent delete, and bulk actions (publish/unpublish, bulk metadata editing covering the same fields as the single editor — title, genre, place, location category, performers, recording date, maqamat, lyricists, riwaya/Quran refs, Hadith book/refs, custom tags and artwork — lyrics generation, retag, delete failed, admin permanent delete). The tracks table separates Genre and Performers into distinct sortable/filterable columns.
- All staff tables (tracks, uploads, performers, places, users, audit, recommendation runs, outbox) support sortable columns, **resizable column widths** (drag a header boundary in RTL or LTR; widths persist per table in browser storage and double-clicking a boundary resets them), **per-column filters on every column** (text, select, numeric-expression and date controls in a filter row under the headers; the filter row and page-level search controls are hidden by default behind a "Show filters" toggle that shows active-filter counts and a clear action; enumerated/multi-choice fields such as status, genre, performer, uploader, format, role, locale, email state, letter, category, precision, city, country, actor, action, entity type, channel and run status use dropdowns rather than free text; Arabic-normalised text matching; numbers accept `>`, `>=`, `<`, `<=`, ranges and `m:ss` durations; dates accept `YYYY-MM-DD`, comparisons, ranges and month/year prefixes), row selection, and contextual bulk actions. Header selection covers the current page; when more results match, the bulk bar offers **"Select all N matching results"** to select every matching row across pages (fetched server-side via `include_ids=1`) and bulk actions are sent in chunks. Audit and recommendation-history tables provide copy/expand bulk actions rather than destructive edits; copying selected audit summaries works across pages (`all=1`). The outbox table is server-paginated (`GET /api/staff/outbox`).
- Lyrics workflow: queue, draft editor, generate-from-audio (local faster-whisper ASR + exact-text word-timestamp alignment to Quran/hadith/adhan units), approve, unpublish.
- Direct add and batch add with full metadata; direct-add shows a local audio preview player as soon as a file is selected or dropped. Batch-add reads embedded tags, maps `TPE2` / `ALBUMARTIST` / `aART` to the recording-place **location category** (resolved or auto-created, attached to new places, and never used as a performer fallback), auto-creates missing performers and places, treats `riwaya` (default Hafs), `quran_refs`, Hadith book and Hadith chapter/number sets as optional in all forms, and has no file-count or time/rate limit for admins while reviewers remain capped at 50 files per request.
- Corrections review with evidence, feedback responses.
- Taxonomy: genres (hierarchical), maqamat, riwayat, location categories, places, performers (with photos).
- Curated sections, recommendations tuning, hadith corpora/entries.
- Users: invite, edit roles, reset password, delete (with last-admin and self-delete safeguards).
- Analytics with charts and CSV export, error groups, audit log, settings and retention maintenance.

### Provenance, signing and verification engine
- Signed metadata fields written to **exact container-native locations** for MP3/AAC (ID3v2.4), FLAC, OGG Vorbis, M4A/MP4 and WAV (ID3 + RIFF `tahb` chunk with iXML fallback).
- **Ed25519 signature** over a deterministic signed payload; public key published at `GET /api/verify/public-key`.
- **Triple embedding**: container tags + private provenance envelope (ID3 `PRIV` / FLAC `APPLICATION` / MP4 `uuid` box / OGG comment / WAV chunk) + trailing provenance record (`TBPR1` footer), so stripped tags can still be detected.
- **Content fingerprint**: SHA-256 of decoded PCM (16 kHz mono signed 16-bit LE). **Acoustic fingerprint**: Chromaprint `fpcalc` when available, spectral fallback otherwise.
- Immutable `provenance_registry` of every signed master version; per-user signed download copies cached by private-tag state.
- **Generated cover art**: tracks without uploaded artwork get an info-rich 800×800 JPEG cover (type, title, performer, place, explicit Arabic shaping with harakat/tashkeel preserved; transparent palette-tinted Tahbeer logo replacing the old geometric ornament; lower title/content divider omitted when both performer and place are empty) before signing, embedded in the master like any other artwork; artwork URLs are versioned and long-cached. Existing generated covers regenerate automatically through the `refresh_default_artwork` startup migration while custom artwork stays untouched.
- Verdicts: `authentic`, `tampered` (with reason: `altered_embedded_field`, `stripped_provenance`, `invalid_signature`, `unknown_key`, …), `not_tahbeer`.
- New masters use the `TAHBEER-EMBEDDED-PAYLOAD-V1` payload header; masters signed before the 2026-12 terminology update remain verifiable through a legacy-header fallback.

See [DESIGN.md](DESIGN.md#provenance-tagging--verification) for the byte-level specification.

---

## Stack

| Layer | Choice | Cost |
|---|---|---|
| Backend | FastAPI, Uvicorn, Pydantic v2 | Free / OSS |
| Database | SQLite (WAL) + FTS5, single file under `/data` | Free / embedded |
| Media | FFmpeg / FFprobe — probing, normalization, HLS, waveforms | Free / OSS |
| Tagging | mutagen, hand-written container parsers | Free / OSS |
| Crypto | `cryptography` Ed25519, Argon2id, HMAC-SHA256 | Free / OSS |
| Speech recognition | faster-whisper (CTranslate2) local, offline: Tarteel fine-tuned Quran Whisper-base + OpenAI Whisper-base multilingual | Free / Apache-2.0 & MIT |
| Acoustic fingerprint | Chromaprint `fpcalc` with spectral fallback | Free / LGPL-2.1 |
| Frontend | React 19, Vite 6, TypeScript, Tailwind CSS 3 | Free / OSS |
| Motion & icons | Framer Motion, lucide-react | Free / OSS |
| Audio playback | hls.js + native `<audio>` | Free / OSS |
| Maps | Leaflet + OpenStreetMap tiles + markercluster | Free |
| Charts | Recharts | Free / OSS |
| Fonts | Alexandria (display headings), IBM Plex Sans Arabic & Inter (UI body), Amiri (long-form), Amiri Quran (Quran text), bundled IBM Plex Sans Arabic TTFs (cover art) | Free / OFL |
| Mushaf pages | quran.ws SVG pages (CDN, optional) | Free |
| Optional email/SMS/Google | Any free SMTP tier, generic SMS webhook/email gateway, Google OAuth | Free tiers |

The whole application ships as **one container**: FastAPI serves the API, the SPA and static assets, and runs an in-process durable SQLite job worker pool (independent uploads and tracks are processed concurrently, with bounded Whisper and FFmpeg slots).

---

## Quick start (Docker)

```bash
docker build -t tahbeer .
docker run -d --name tahbeer \
  -p 8000:8000 \
  -v tahbeer-data:/data \
  -e TAHBEER_ENV=development \
  -e TAHBEER_APP_ORIGIN=http://localhost:8000 \
  tahbeer
```

Open <http://localhost:8000/ar> (or `/en`). In `development` mode the app is `noindex`, and auth links (verification / password reset) are returned to the UI because no SMTP server is configured by default.

The image includes FFmpeg, optional Chromaprint tools, and the offline faster-whisper models at `/opt/whisper/quran` (Tarteel Quran-tuned) and `/opt/whisper/general` (multilingual Whisper-base). The first start seeds reference data (Quran, hadith, taxonomy, demo accounts) and, unless disabled, an 18-track demo catalog whose masters are processed asynchronously by the concurrent worker pool (HLS renditions, fingerprints and waveform run in parallel per track; upload analysis runs Whisper without word timestamps since suggestions only need text). Wait until tracks appear as READY (usually well under a minute on a modest server; the first `/api/ready` after start is a good check).

### Local development

Prerequisites: Python 3.12+ (tested on 3.14), Node.js 20+, FFmpeg/FFprobe, optional `fpcalc` and optional faster-whisper model directories for local transcription (`TAHBEER_WHISPER_QURAN_MODEL`, `TAHBEER_WHISPER_GENERAL_MODEL`).

```powershell
# Backend
python -m venv .venv
.\.venv\Scripts\pip install -r backend\requirements.txt
$env:PYTHONPATH="backend"; $env:TAHBEER_DATA_DIR="$PWD\data"
$env:TAHBEER_FFMPEG="ffmpeg"; $env:TAHBEER_FFPROBE="ffprobe"
.\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# Frontend dev server (proxies /api to 127.0.0.1:8000, see frontend/vite.config.ts)
cd frontend
npm install
npm run dev        # http://localhost:5173
npm run build      # outputs frontend/dist, served by FastAPI
npm run typecheck
```

> On Windows machines where Application Control blocks Rollup's native `.node` addon, use a Linux container/WSL or a local Rollup WASM workaround; Linux Docker builds are unaffected.

### Seeded accounts

| Role | Email | Password |
|---|---|---|
| Admin | `admin@tahbeer.local` | `TahbeerAdmin!2026` |
| Reviewer | `reviewer@tahbeer.local` | `TahbeerReview!2026` |
| Listener | `listener@tahbeer.local` | `TahbeerList!2026` |
| Listener 2 | `listener2@tahbeer.local` | `TahbeerList2!2026` |

The admin password can be changed on first boot with `TAHBEER_ADMIN_PASSWORD`. **Change or remove the demo accounts before using a deployment for real content.** Login at `/ar/login`; staff console at `/ar/staff` (separate staff session cookie).

### Demo catalog

The seed data covers:

- **114 surahs / 6,236 ayahs** (Uthmani text with page/juz data) for the Mushaf and lyric alignment.
- **20 riwayat** (all ten readings with both transmitters each), **8 maqamat**, **17 genres** (hierarchical: recitations, studio, taraweeh, tahajjud, events, adhan, nasheeds, hidaa, duaa, hadith, …), **11 performers**, places across Saudi Arabia/Egypt/Yemen and location categories.
- **4 hadith entries** from Al-Nawawi's Forty in a browsable corpus (book → chapter → number).
- **Curated sections** including "Editors' Picks" and seasonal "نفحات رجب / Rajab Reflections" (seasonal titles follow the «نفحات {month} / {month} Reflections» pattern).
- **18 demo tracks** covering every audio type: 8 real Quran recitations (everyayah.com), 1 adhan (islamcan.com) and 9 Arabic TTS demo clips (nasheed, hidaa, duaa, hadith). Each is processed end-to-end: analyzed, mastered, HLS-packaged, waveforms generated, tagged and signed, with generated info-rich JPEG cover art (Tahbeer logo, type, title, performer, place, harakat-aware Arabic) and seeded approved lyrics (Quran ayah timings, hadith alignment, adhan phrases, planned lines).
- Demo playlists, favorites, ratings and comments are created on demand by the seed logic; smoke-test fixtures are **not** part of the seed.

Set `TAHBEER_SEED_DEMO=0` before first boot to skip the demo catalog (reference data and accounts are still created).

The demo assets are development fixtures. Real recitations and nasheeds should only be uploaded with the rightsholders' permission; see [Asset sources & licences](#asset-sources--licences).

---

## Configuration

All configuration is environment variables. See [.env.example](.env.example) for a ready-to-copy list.

| Variable | Default | Purpose |
|---|---|---|
| `TAHBEER_ENV` | `development` | `production` enables indexing, HSTS and secure cookies; any other value forces `noindex` |
| `TAHBEER_DATA_DIR` | `<repo>/data` | Root for DB, storage, keys, caches (mount a volume at `/data` in Docker) |
| `TAHBEER_DB_PATH` | `<data>/tahbeer.db` | Override DB file path |
| `TAHBEER_STATIC_DIR` | `<repo>/frontend/dist` | Built SPA directory (Docker: `/app/frontend/dist`) |
| `TAHBEER_SEED_ASSETS` | `<repo>/seed_assets` | Demo audio/Quran JSON fixtures |
| `TAHBEER_APP_ORIGIN` | `http://localhost:8000` / prod default | Public origin used for cookies, links, sitemap, robots |
| `TAHBEER_CORS_ORIGINS` | same as app origin | Comma-separated allowed origins; credentialed state-changing requests are origin-checked |
| `TAHBEER_COOKIE_SECURE` | `true` in production | `Secure` flag on session cookies |
| `TAHBEER_COOKIE_DOMAIN` | unset | Optional cookie `Domain` |
| `TAHBEER_SESSION_DAYS` / `TAHBEER_STAFF_SESSION_DAYS` | `30` / `7` | Session lifetimes |
| `TAHBEER_ADMIN_EMAIL` / `TAHBEER_ADMIN_PASSWORD` | `admin@tahbeer.local` / `TahbeerAdmin!2026` | First-boot administrator |
| `TAHBEER_SEED_DEMO` | `1` | Seed the 18-track demo catalog |
| `TAHBEER_FFMPEG` / `TAHBEER_FFPROBE` / `TAHBEER_FPCALC` | `ffmpeg` / `ffprobe` / `fpcalc` | Media tool binaries |
| `TAHBEER_WHISPER_QURAN_MODEL` | empty | Directory of the Tarteel Quran faster-whisper model (Docker: `/opt/whisper/quran`) |
| `TAHBEER_WHISPER_GENERAL_MODEL` | empty | Directory of the multilingual Whisper-base model (Docker: `/opt/whisper/general`) |
| `TAHBEER_WHISPER_THREADS` / `TAHBEER_WHISPER_WORKERS` / `TAHBEER_WHISPER_BEAM` | `4` / `2` / `3` | CPU threads, concurrent transcription slots and beam width for local transcription |
| `TAHBEER_WORKER_CONCURRENCY` | `3` | Background worker threads processing independent jobs (uploads, tracks, lyrics) in parallel |
| `TAHBEER_FFMPEG_CONCURRENCY` | CPU count, clamped `2`–`6` | Cap on simultaneous FFmpeg processes across the worker pool and per-track pipelines |
| `TAHBEER_MUSHAF_CDN` | `https://cdn.quran.ws/svg/pages/v1.1.1` | Base URL for Mushaf page SVGs |
| `TAHBEER_EXPOSE_AUTH_LINKS` | `0` | Dev/demo only: return verification/reset links in API responses when no SMTP is configured; never takes effect when `TAHBEER_SMTP_HOST` is set |
| `TAHBEER_SIGNING_KEY_PEM` | auto-generated in `<data>/keys/signing_key.pem` | Ed25519 private key PEM (PKCS#8). Back it up — it defines your `key_id` and verifies all masters |
| `TAHBEER_HMAC_KEY` | auto-generated in `<data>/keys/hmac.key` | HMAC secret for signed tokens and pseudonymisation |
| `TAHBEER_MAX_UPLOAD_MB` / `TAHBEER_MAX_VERIFY_MB` | `500` / `500` | Upload and verification-size limits |
| `TAHBEER_MAX_ARTWORK_BYTES` | `5242880` | Artwork size limit (validated by content, not extension) |
| `TAHBEER_DOWNLOAD_TTL_MIN` | `15` | Signed download link lifetime |
| `TAHBEER_WORKER_ENABLED` | `1` | Run the in-process job worker |
| `TAHBEER_SMTP_HOST` / `_PORT` / `_USER` / `_PASSWORD` / `_FROM` / `_STARTTLS` | unset | Real email delivery via any free SMTP provider; without it, emails are logged and kept as `SKIPPED` in the outbox |
| `TAHBEER_SMS_WEBHOOK_URL` / `_TOKEN` / `TAHBEER_SMS_EMAIL_GATEWAY` | unset | Free SMS delivery via a self-hosted gateway webhook or carrier email-to-SMS gateway |
| `TAHBEER_GOOGLE_CLIENT_ID` / `_SECRET` / `_REDIRECT_URI` | unset | Optional Google OAuth for listeners (never grants staff roles) |
| `TAHBEER_RETENTION_SWEEP_MIN` / `TAHBEER_RECS_REBUILD_MIN` / `TAHBEER_TRENDING_MIN` | `60` / `30` / `10` | Maintenance cadences |

> **Keys are data.** Back up `<data>/keys/` with your database. If the signing key is lost, existing masters verify as `unknown_key` until the same key is restored.

---

## Data directory layout

```
/data/
  tahbeer.db                     SQLite (WAL) database
  keys/
    signing_key.pem              Ed25519 private key (0600)
    hmac.key                     server HMAC secret
  tmp/                           incoming upload spool before quarantine
  storage/
    quarantine/<upload_id>/      uploaded originals + analysis (waveform, snapshot)
    masters/<track_id>/master.<ext>   normalized, tagged, signed master
    public/
      hls/<track_id>/            master.m3u8 + 64k/128k/192k playlists/segments
      waveforms/<track_id>.json  720-bucket waveform
      artwork/<track_id>.<ext>   validated normalized artwork
    downloads/<user_id>/         per-user signed copies (cached)
    evidence/<correction_id>/    reviewer-only correction evidence
    performers/                  performer photos
    seed/                        cached seed copies (optional)
```

Quarantine, masters, downloads, evidence and keys are **never** served statically; media routes stream them with authorization/validation.

---

## Verification in practice

- `GET /api/verify/public-key` returns algorithm, `key_id`, raw public key (base64/hex) and fingerprint.
- `POST /api/verify` accepts `multipart/form-data` with a `file` field (up to `TAHBEER_MAX_VERIFY_MB`) and returns the verdict, reasons, embedded fields, computed embedded payload digest, signature status, `provenance_registry` match (content & acoustic), and container/format info.
- The public **Verify** page (`/{locale}/verify`) wraps this endpoint with bilingual results and drop-zone UX.
- Typical outcomes:
  - **authentic** — signature, payload digest, envelope and registry all agree (including valid per-user download copies, which report private rating/comment/publisher as read).
  - **tampered** — e.g. `altered_embedded_field` when a tag or payload was edited, `stripped_provenance` when the signature/trailer/private block was removed but the audio still matches the registry, `invalid_signature` / `unknown_key` / `invalid_envelope`.
  - **not_tahbeer** — no Tahbeer provenance; setting a `Tahbeer` copyright tag is not enough.
- Masters signed with the earlier v1 payload header remain verifiable via the legacy-header fallback; newly signed masters always use the embedded payload header.

---

## API overview

All API routes are under `/api`. Session auth uses HttpOnly, SameSite=Lax cookies: separate `public` and `staff` sessions. JSON errors use `{ "error": { "code", "message", "detail"? } }`.

- **Auth** `/api/auth/*` — register, login, logout, refresh, me, verify-email, resend-verification, forgot/reset password, Google OAuth, plus `/api/me` PATCH and `/api/me/delete`.
- **Public** — `/api/config`, `/api/options`, `/api/taxonomy`, `/api/surahs`, `/api/mushaf/*`, `/api/home`, `/api/tracks`, `/api/tracks/{id_or_slug}`, `/api/tracks/{id}/lyrics`, `/api/performers`, `/api/performers/{id}`, `/api/map`, `/api/timeline`, `/api/hadith/browse`, `/api/recommendations`, `/api/recommendations/next`, `/api/verify`, `/api/verify/public-key`, `/api/health`, `/api/ready`, telemetry ingest (`/api/telemetry/listen`, `/api/analytics/events`, `/api/errors/report`).
- **Library (listener)** — favorites, playlists, bulk library actions, ratings, comments, notifications, uploads, download copies (+ status and signed file route).
- **Uploads** — `POST /api/uploads` accepts signed-in listeners and guests (multipart metadata + optional `contact_email`); guest submissions return a one-time `access_token` (stored hashed) used for `GET /api/uploads/{id}?token=…` status checks while `/api/uploads/mine` serves signed-in users.
- **Media** — `/api/media/stream/{track_id}` (progressive/range fallback), `/api/media/hls/{track_id}/{filename}`, `/api/media/waveform/{track_id}`, `/api/media/artwork/{track_id}`, performer photos.
- **Community** — feedback and corrections (create/list/detail; evidence is gated to the owner while pending and to staff).
- **Staff** (`/api/staff/*`) — login/logout/me, dashboard, jobs, uploads, tracks, lyrics, corrections, feedback, sections, taxonomy, performers, places, location-categories, users, analytics (+ CSV export), errors, audit, outbox, recommendations, hadith, settings, direct-add, batch-add, retention maintenance, search rebuild, retag-all.

Route-level rate limits apply (login 25/15 min, register 10/h, uploads 24/h, verify 60/h, direct-add 120/h, batch-add 12/h, etc., plus a global per-IP cap); admin batch-add is exempt from file-count, time/rate and total request-size limits.

---

## Testing

- `tools/smoke_test.py` is an end-to-end API test: public endpoints, auth lifecycle (register/verify/reset/self-delete), staff permissions and role safeguards, uploads → review → approve → publish → edit/retag/unpublish (including guest uploads with access token and contact email, free-text performer/place resolution and generated default artwork), lyrics workflow, taxonomy (all 20 riwayat), corrections/evidence privacy (restricted fields), download copies, **provenance verification** (authentic, tampered tag, stripped provenance, not-Tahbeer, spoofed copyright), analytics/CSV, audit, settings and maintenance.
- Run against a **fresh** data directory (the test mutates data):

```powershell
$env:SMOKE_BASE="http://127.0.0.1:8000"
.\.venv\Scripts\python tools\smoke_test.py
```

- `tools/fetch_seed_assets.py` generates the seed audio manifest and downloads the Quran JSON. Generated cover art is produced at runtime by `backend/app/artwork.py` (Pillow BASIC layout + Arabic base-letter reshaping with harakat anchored over their letters, bundled IBM Plex Sans Arabic TTFs under `backend/app/assets/fonts/`, and transparent two-layer logo mask rasters at `backend/app/assets/tahbeer-logo-primary.png` and `backend/app/assets/tahbeer-logo-secondary.png` tinted from each cover palette), Quran text uses **Amiri Quran** bundled via `@fontsource/amiri-quran`, and the brand SVG/icon assets live in `frontend/public/`. Recording cards on the home/browse grids group favorite, playlist, rating, download and staff-edit actions inside a 3-dot menu.

---

## Deployment

The included [Dockerfile](Dockerfile) is multi-stage:

1. `node:22-bookworm-slim` installs the frontend lockfile and runs `vite build`.
2. `python:3.12-slim-bookworm` installs FFmpeg (+ Chromaprint when packaged), `libgomp1` and the faster-whisper requirement, downloads the pinned Tarteel Quran + OpenAI Whisper-base CTranslate2 models into `/opt/whisper`, copies the backend, seed assets and built frontend, creates `/data`, and runs as non-root user `tahbeer` with `uvicorn` on port 8000 (`--workers 1`, required because the job worker is in-process).
3. Healthcheck: `GET /api/health`; readiness (DB writable, storage writable, FFmpeg/FFprobe, worker heartbeat, signing key): `GET /api/ready`.

Production checklist (also used by the Coolify deployment at **https://tahbeer.ghawadi.com**):

- `TAHBEER_ENV=production`
- `TAHBEER_APP_ORIGIN=https://tahbeer.ghawadi.com`, `TAHBEER_CORS_ORIGINS=https://tahbeer.ghawadi.com`
- Persist a volume at **`/data`**
- Expose port **8000**; proxy sets HTTPS (HSTS and `Secure` cookies come from production mode)
- Optional: set `TAHBEER_SMTP_*` for real email delivery, `TAHBEER_ADMIN_PASSWORD` for a fresh admin, back up `/data/keys` and `/data/tahbeer.db`
- Do **not** set `TAHBEER_EXPOSE_AUTH_LINKS` in production unless you deliberately want demo auth links in API responses

Indexing behavior: in production, public routes are indexable with a generated `robots.txt` and `sitemap.xml`, while `/api/*` and `/*/staff*` send `X-Robots-Tag: noindex, nofollow`. In every non-production mode, `robots.txt` disallows everything and all responses carry `noindex`.

---

## Security notes

- Argon2id password hashing (3 iterations, 64 MiB); password-strength validation; generic login/reset responses; per-IP + per-account throttling.
- Separate `public` and `staff` cookies, hashed session tokens, rotation on privilege changes, session revocation on password change/reset/deletion.
- Explicit-origin validation for credentialed mutations, CSP, HSTS in production, `nosniff`, `X-Frame-Options: DENY`, Referrer-Policy and Permissions-Policy.
- Uploads are content-validated (extension + container probe), stored in quarantine, and never executed or statically served; remote artwork fetch blocks private/loopback/link-local targets and validates decoded image bytes.
- Evidence uploads are private to the correction owner and staff; other users receive 404.
- Telemetry stores pseudonymised identifiers (HMAC), never raw IPs in analytics tables.
- Staff safeguards: cannot delete/demote the last admin, cannot delete self, last-admin checks on role changes; reviewers cannot access admin-only areas.

---

## Asset sources & licences

- **Code**: this repository is original work built for Tahbeer.
- **Demo Quran recitation snippets**: [everyayah.com](https://everyayah.com) (public free recitation archive) — used only as tiny demo fixtures; verify rights for any real publication.
- **Demo adhan clip**: [islamcan.com](https://www.islamcan.com) free audio.
- **Synthetic demo clips** (nasheed/hidaa/duaa/hadith): generated locally with free Arabic neural text-to-speech and are not real recitations; they exist so every workflow can be demonstrated. Replace with real, licensed recordings for production content.
- **Quran text**: Tanzil Uthmani text packaged in `seed_assets/quran-uthmani.json`; **Mushaf page SVGs**: quran.ws CDN.
- **Fonts**: Alexandria, IBM Plex Sans Arabic, Inter, Amiri, Amiri Quran (SIL OFL / Google Fonts, all bundled via `@fontsource` for the UI); IBM Plex Sans Arabic TTFs used for generated cover art are bundled under `backend/app/assets/fonts/` with their OFL licence.
- **Map tiles**: OpenStreetMap contributors (ODbL); attribution is shown on the map.
- **Speech recognition models**: `tarteel-ai/whisper-base-ar-quran` (Apache-2.0; CTranslate2 conversion by `hkhan0327`) and `Systran/faster-whisper-base` (OpenAI Whisper-base, MIT), downloaded at the pinned revisions in the Docker build.
- **FFmpeg, Chromaprint, Leaflet, hls.js, React, FastAPI, etc.**: their respective open-source licences.
