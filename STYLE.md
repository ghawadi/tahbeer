# Tahbeer — Style Guide

The visual language of **تحبير · Tahbeer**: a calm, editorial, manuscript-inspired interface that feels at home in Arabic first and English second. This document is the reference for tokens, typography, layout, components, motion and bilingual copy.

For architecture and data rules see [DESIGN.md](DESIGN.md); for setup see [README.md](README.md).

---

## 1. Brand essence

- **Name**: تحبير (Tahbeer) — from *tahbīr*, adorning/refining a recitation with care. English wordmark: **Tahbeer**.
- **Tagline (AR)**: *صوتٌ يُروى بإسناد، ومكتبةٌ تُنتقى بعناية.*
- **Tagline (EN)**: *Authentic voices, carefully curated.*
- **Personality**: scholarly, serene, warm, precise. A digital manuscript room rather than a streaming billboard.
- **Motifs**:
  - **Emerald / deep teal** (`brand`) — ink, trust, the green of manuscript bindings.
  - **Warm parchment** (`bg`, `surface`) — aged paper in light mode; deep pine-teal night in dark mode.
  - **Muted gold** (`gold`) — illumination, borders, active lyric, star ratings, small ornaments.
  - **Geometric star & arch patterns** — low-opacity SVG backgrounds (`.pattern-stars`, `.pattern-arch`, `divider-gold`) used sparingly on hero and section headers; never behind dense text.
  - **Artwork tiles** — square cover art with jewel-tone gradients (emerald, teal, indigo, amber, rose, sand, midnight, slate) and subtle geometric stars echoing Islamic manuscript tiles; default covers are generated server-side as optimized 800×800 JPEGs carrying minimal track info (type, title, performer, place) with explicit Arabic shaping, and uploaded artwork is validated and normalized. Consistent radii are applied in UI.
- **Do**: generous whitespace, calm surfaces, one accent per action, readable line lengths, soft elevation.
- **Don't**: neon gradients, glassmorphism overuse, decorative Arabic calligraphy used as texture, mixed Latin/Arabic display type in the same line unless unavoidable (e.g. "Tahbeer" wordmark lock-up in the header).

---

## 2. Color system

All colors are CSS variables stored as **space-separated RGB triplets** and consumed through Tailwind's `<alpha-value>` tokens: `bg-bg`, `text-ink`, `border-line`, `bg-surface/90`, `text-gold`, etc. Themes switch via `[data-theme="light"]` / `[data-theme="dark"]` on `<html>`; the initial value is applied before paint by `/theme-init.js` from saved preference or system setting. The default theme setting is **system** (follows `prefers-color-scheme` until the user chooses light/dark).

| Token | Light RGB | Light hex | Dark RGB | Dark hex | Usage |
|---|---|---|---|---|---|
| `bg` | 245 240 229 | `#f5f0e5` | 5 18 20 | `#051214` | Page background |
| `surface` | 255 252 245 | `#fffcf5` | 9 29 31 | `#091d1f` | Cards, panels, inputs, header surfaces |
| `surface2` | 238 228 209 | `#eee4d1` | 14 43 45 | `#0e2b2d` | Recessed areas, hover fills, skeleton |
| `ink` | 16 35 33 | `#102321` | 238 244 238 | `#eef4ee` | Primary text and icons |
| `muted` | 89 104 99 | `#596863` | 152 174 168 | `#98aea8` | Secondary text, labels, table headers |
| `line` | 216 204 182 | `#d8ccb6` | 28 58 59 | `#1c3a3b` | Hairlines, card borders, dividers |
| `brand` | 12 92 83 | `#0c5c53` | 58 190 172 | `#3abeac` | Primary actions, links, active filters, focus | 
| `brand2` | 8 64 58 | `#08403a` | 120 222 204 | `#78decc` | Primary hover, gradient partner |
| `gold` | 163 114 32 | `#a37220` | 226 184 102 | `#e2b866` | Illumination accents, kicker text, stars, active lyric |
| `goldsoft` | 231 198 128 | `#e7c680` | 111 86 37 | `#6f5625` | Decorative gold fills |
| `danger` | 179 38 30 | `#b3261e` | 239 107 97 | `#ef6b61` | Errors, destructive actions |
| `success` | 30 123 77 | `#1e7b4d` | 76 195 138 | `#4cc38a` | Approvals, authentic verdict, online status |
| `warn` | 164 90 6 | `#a45a06` | 231 163 76 | `#e7a34c` | Pending/review states, cautious notices |

Conventions:
- In **dark mode**, primary buttons use dark text on bright `brand` (`dark:text-[#041817]`) and gold buttons use dark text (`dark:text-[#1d1608]`); never white-on-bright-teal.
- Text on colored surfaces: white on `danger`, `brand`, `gold` in light mode (verify contrast; brand and gold pairs in the codebase use white in light, dark ink in dark).
- Body background includes two large, soft radial washes of `brand` (9% alpha) and `gold` (8% alpha) fixed behind content.
- Selection is `gold/35` with `ink` text. Scrollbars are thin and `line`-colored.
- Semantic verdict colors: `success` for **authentic** / approved / published; `danger` for **tampered** / rejected / errors; `muted` + `surface2` for **not_tahbeer** / draft / archived. Never rely on color alone — always include an icon/label.

Mushaf pages deliberately keep their own light parchment surface (`#fbf3df`) in both themes (`.mushaf-frame`) to preserve the printed-page character, framed by a thin gold hairline and deep shadow.

---

## 3. Typography

Fonts are **self-hosted** via Fontsource (UI families and Amiri Quran; no external font CDN, CSP-friendly):

| Role                               | Font                                                            | Weights           | Notes                                                                                                                                    |
| ---------------------------------- | --------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Display / headings                 | **Alexandria**                                                  | 400–700           | `font-display` and all `h1–h3` in both Arabic and English; bundled via `@fontsource/alexandria` (Arabic + Latin subsets)                 |
| UI body (Arabic)                   | **IBM Plex Sans Arabic**                                        | 300–700           | `font-sans` default; designed for Arabic UI legibility                                                                                   |
| UI body (English)                  | **Inter**                                                       | 400–700           | `font-latin` / applied to `html[lang="en"] body`; Latin numerals and English copy                                                        |
| Quranic text / ayahs               | **Amiri Quran**                                                 | 400               | `.font-quran` for Uthmani ayah text, with tashkeel; bundled via `@fontsource/amiri-quran`                                                |
| Long-form reading (hadith, quotes) | **Amiri**                                                       | 400, 700          | `.font-amiri` for classical Arabic passages; fallback for Quran text                                                                     |

Type usage:
- **Headlines (h1)**: page-level statements, `text-3xl sm:text-5xl` display, bold, generous line-height (`leading-tight`–`leading-snug`). English headings get `-0.01em` tracking.
- **Section titles**: `.section-title` (`text-2xl sm:text-3xl font-display font-bold`), usually paired with a `.kicker` above (small uppercase gold label with an icon) and a `.divider-gold` or ornament.
- **Body**: `text-sm`–`text-base`, `leading-6/7`, `text-ink/85`; secondary text `.muted` (`text-muted`).
- **Labels**: `.label` (`text-xs font-semibold text-muted`), left/start aligned above inputs.
- **Numbers/time**: tabular figures; **Western digits `0 1 2 3 4 5 6 7 8 9` are used everywhere in both locales** via `num()`, `formatDuration()`, `compactNum()` and `Intl` `nu-latn`; never render Arabic-Indic digits in UI copy, dates, counts or static text. Use an explicit `dir="ltr"` on time badges/codes/versions/hashes to avoid bidi mixing.
- **Hashes / keys / technical strings**: use a monospace stack (`font-mono`), `dir="ltr"`, `break-all`, `text-xs`, muted surface, copy button.

---

## 4. Layout, spacing & elevation

- **Container**: `.container-page` — `max-w-[1280px]`, centered, responsive padding `px-4 sm:px-6 lg:px-8`.
- **Spacing rhythm**: 4px base; content sections use `space-y-10` to `space-y-16`; cards use `p-4`–`p-6`; dense staff tables use tighter `py-2.5`.
- **Radii**: buttons and chips are `rounded-full`; inputs and small panels `rounded-2xl`; cards/panels `rounded-3xl`; hero media `rounded-4xl` (`2rem`) or custom; artwork uses `rounded-2xl` inside cards.
- **Borders**: 1px `border-line` (often `/80` on panels) is the default separator. Gold or brand border shifts mark hover/active/focus.
- **Shadows** (`tailwind.config.js`):
  - `shadow-soft` — resting cards/panels (`0 10px 35px -18px ink/35%`).
  - `shadow-lift` — hover-lifted cards (`0 22px 50px -24px ink/45%`).
  - `shadow-glow` — emphasis/player accents (gold ring + brand glow).
  - Elevation is used lightly: `.panel` (rounded 3xl, bordered, 90% surface with subtle 10px backdrop blur) → `.panel-flat` (solid, 2xl) → modals (fixed overlay `bg-black/50`, centered panel, focus trap) → expanded player (fixed bottom, `z-[100]`, above safe-area padding).
- **Surfaces**: default page → cards on `surface/90` → inner wells on `surface2` or `bg-bg/60`. On the player bar, dark translucent gradients sit over content with blur.
- **Grids**: browse cards `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5`; performer/hadith cards similar; staff pages use full-width panels and responsive tables (horizontal scroll wrapper `.table-base`), never cramped columns.
- **Breakpoints**: Tailwind defaults (sm 640, md 768, lg 1024, xl 1280). Header nav collapses to a sheet/drawer on small screens; bottom mini-player respects `env(safe-area-inset-bottom)` (`.safe-bottom`).
- **Motion**: see §7.
- **Dark-mode maps**: Leaflet tiles get an inverted, hue-rotated filter to match the night palette; markers use brand gradient with gold border and a rotated teardrop (`.tb-marker`), cluster circles use brand tones.

---

## 5. RTL & bilingual rules

1. **Logical properties only** in components: use `start-*`/`end-*`, `ms-*`/`me-*`, `ps-*`/`pe-*`, `text-start`/`text-end`, `border-s`/`border-e`, `rounded-s-*`/`rounded-e-*`. Avoid physical `left`/`right` except inside deliberately LTR-isolated elements (e.g. waveform timeline, code, time badges with `dir="ltr"`).
2. **Direction is data-driven**: `<html lang="ar" dir="rtl">` by default; switching to English sets `lang="en" dir="ltr"`. Do not hardcode `dir="rtl"` on page wrappers; use logical spacing so both directions work.
3. **Mixed-direction islands**: numbers, durations, version tags, URLs, hashes, file names and code get an explicit `dir` (`ltr` for technical tokens and Latin-digit durations even in Arabic). Icons that imply direction (arrows, chevrons, "next/prev", page-turn origins) flip via logical classes or `rtl:rotate-180` / `rtl:-scale-x-100`.
4. **Mirroring**: navigation order flows with direction automatically; carousels/horizontal scrollers use logical flex order and scroll-snap; progress bars fill from the inline start (or are explicitly `dir="ltr"` when time is linear — audio scrubbers stay visually LTR-invariant? **Decision**: scrubbers follow the document direction via native `<input type="range">` behavior and labels are locale-formatted, keeping interaction expectations native on each side).
5. **Locale switcher**: a single compact link/button labelled `EN` in Arabic and `العربية` in English (with globe icon and `aria-label`), preserving the current route and query string while swapping the `/ar|/en` prefix.
6. **Copy in code**: `l(ar, en)` returns the string for the active locale. Both strings must be written — never ship English-only or Arabic-only keys. Use `dir="auto"` on user-generated content (comments, names, corrections) to prevent bidi breakage.
7. **Punctuation/quotes**: Arabic copy uses `،` `؛` `؟` and «…» or none; English uses standard ASCII punctuation. Avoid mixing Latin punctuation inside Arabic sentences except for technical tokens.
8. **Numerals & dates**:
   - Both Arabic and English UI use Western digits `0-9` (`ar-SA-u-nu-latn` in Arabic, `en-US` in English) via `num()`, `formatDuration()`, `compactNum()`, `formatDate()`, `formatDateTime()` and `timeAgo()`; Arabic-Indic digits are never rendered.
   - Recording dates display **Gregorian + Umm al-Qura Hijri** (`formatDualDate`), respecting precision (`day` → full date; `month` → month/year; `year` → year + spanned Hijri years). Typical long form: `15 مارس 2024 م · 5 رمضان 1445 هـ` / `March 15, 2024 · Ramadan 5, 1445 AH`.
   - Relative times ("منذ 3 ساعات", "3 hours ago") are localized; absolute tooltips use the dual calendar.
9. **Forms**: labels above fields, start-aligned; inputs inherit direction from document (`dir="auto"` for mixed content like URLs/emails); placeholders are examples, not labels; validation messages appear below the field with an icon, in the active locale.
10. **Hijri vs Gregorian visual weight**: primary date is the locale's natural default (Hijri first in Arabic contexts where shown as a badge, Gregorian first in English), both always present on track/profile details.

---

## 6. Components

### 6.1 Buttons
| Class | Appearance | Use |
|---|---|---|
| `.btn-primary` | `bg-brand`, white text, pill, soft shadow | Main CTA (play all, save, sign in) |
| `.btn-gold` | `bg-gold`, white/dark text | High-emphasis secondary ("Verify", featured actions, artist CTA) |
| `.btn-secondary` | bordered surface, hover gold border | Neutral actions (filters, cancel, back) |
| `.btn-ghost` | text only, hover surface2 | Tertiary/inline actions |
| `.btn-danger` | `bg-danger` | Destructive confirm actions only |
| `.btn-icon` | 40×40 circular bordered icon button | Player controls, card actions, toolbar icons |
| `.btn-sm` | compact padding | Card actions, table row actions |

All buttons: focus-visible gold outline (2px, offset 2px), active scale 0.97, disabled 50% opacity + no pointer, icon + label with `gap-2`; icon-only buttons require bilingual `aria-label` and `title`. Loading state replaces the leading icon with a spinner and disables the button while preserving width.

### 6.2 Chips, badges, filters
- `.chip` — pill, bordered, `surface` background, `text-xs font-medium`; `.chip-active` switches to `brand/15` fill, `brand` text, `brand/50` border. Filter chips include a count after the label. Filter groups collapse/expand with a chevron and section title; the filter rail is sticky on desktop and a drawer/sheet on mobile.
- `.badge` — small status pills: `.badge-brand` (type/riwaya), `.badge-gold` (featured/seasonal), `.badge-success` (approved/published/authentic), `.badge-warn`/`.badge-gold` (pending/review), `.badge-danger` (rejected/failed/tampered), `.badge-muted` (draft/unpublished). Keep badge text to 1–2 words; pair with icon for status clarity.
- **Active filter summary** above results: removable chips + "clear all" + result count, reflecting URL state.

### 6.3 Cards
- **Track card** (`components/tracks.tsx`): cover image (square, hover brightness shift) with overlay controls: centered gold circular play button (translucent 90% opacity, slides/fades up on hover/focus-within, always visible on touch), top-start badges (leaf genre, synced lyrics), bottom-start duration pill; below: title link (clamped 2 lines, brand hover), performer line, place/city line, compact meta row (play count, date, rating stars if rated, actions: favorite, playlist, rate, download). The whole card lifts with `.card-lift` and shadow; card is an `<article>`; nested interactive elements never wrap in a parent `<a>`. Public cards never expose the audio-type taxonomy or genre path.
- **Row/list view**: compact horizontal layout with index/play, 48px artwork, title/performer, meta chips, duration, actions; used for search results, queue items, staff pickers.
- **Panel**: `.panel` for content containers; header with kicker/title + optional actions; consistent internal padding.
- **Performer card**: circular portrait (or calligraphic initial fallback), name, role chip, counts.
- **Empty states**: centered illustration/icon (lucide or ornament), short bilingual title, explanatory sentence, primary action. Never blank.
- **Skeletons**: `.skeleton` pulsing `surface2` blocks matching the final card/list dimensions.

### 6.4 Navigation
- **Public header**: sticky translucent surface with blur and bottom hairline. Order (RTL start→end): brand lock-up (`Logo` colored mihrab/sound-wave mark + «تحبير» wordmark, linking home) → primary nav links (Home, Browse, Mushaf, Hadith, Performers, Map, Timeline) with active indicator (brand/gold underline or pill) → search button (opens command-style search overlay/sheet) → theme toggle (cycles system → light → dark, icon reflects state, aria-label describes next state) → language switch → upload CTA (gold or secondary pill) → account menu (avatar/initial or login button). Mobile collapses nav into a menu sheet; search remains one tap away.
- **Footer**: brand + tagline, quick links grouped bilingual, indexing-safe note, asset credits (including OpenStreetMap attribution requirement), locale/theme shortcuts, copyright line without year noise.
- **Staff layout**: left/start sidebar (desktop) with grouped nav and role-filtered items, top bar with page title, staff identity + role badge, link back to public site, logout; mobile uses a drawer. The visual language stays consistent (same tokens) but denser tables and forms.

### 6.5 Player
- **Mini bar** (fixed bottom, `z-[100]`): gradient surface over blur with top gold hairline; thin progress bar across the top edge; start: artwork thumb + title/performer link; center: transport controls (prev, play/pause gold circular, next), time readout with Western digits and `dir` set on duration spans, expand chevron; end: volume/speed (1×→1.25×→1.5×→2×), queue/lyrics toggles, download/favorite; safe-area padding on mobile. On narrow screens, secondary controls collapse into an overflow sheet while transport and title remain.
- **Expanded player**: full-width bottom sheet/drawer with artwork, large timeline with waveform (`.waveform-bar` heights, gold played portion, brand/gold cursor), synced lyrics scroll area (`.lyrics-scroll` with top/bottom fade mask; active line `.lyric-line-active` gold, lifted 1px, neighbors muted/70%), queue/suggestions tabs, source/quality badge (HLS/Progressive), sleep timer. Clicking a lyric line seeks to its timestamp. Keyboard: Space toggles play, ←/→ seek 5 s (direction-aware), ↑/↓ volume, M mute, L lyrics.
- **States**: loading spinner on play button; error toast + inline retry; autoplay blocked prompts gentle "tap play" hint; offline/unavailable disables controls with explanatory text.

### 6.6 Forms & modals
- `.input` (rounded-2xl, `bg-bg/60`, 1px line, focus ring `brand/20` + brand border), `.label` above, optional hint below in muted text, error text in `danger` with icon. Textareas auto-grow where reasonable. Selects use native styling with custom chevron respecting direction. Checkboxes/toggles use brand accent; radio groups use segmented cards for 2–3 options. Binary switches use `role="switch"` with an LTR-isolated track (`dir="ltr"`) so the knob geometry is consistent in RTL.
- Forms always show a clear primary submit (loading state, disabled while submitting) and a secondary cancel/back.
- **Shared metadata inputs** (`components/inputs.tsx`): `PerformersInput` and `PlaceInput` are chip/combobox fields accepting free-text values in addition to existing catalog suggestions (resolved find-or-create on save); `PlaceInput` shows an explicit «إضافة مكان جديد» action for free-text entries and handles Enter without submitting the form; `RecordingDateInput` collects a friendly year with optional month/day and precision; `TagsInput` creates chips from Enter/comma input. All genre selects in upload/staff metadata forms are flat single-level lists including base and child types. For recitations, riwaya and surah/ayah sets are optional in all staff forms (riwaya defaults to Hafs; empty surah sets allowed). For Hadith recordings, the Hadith book and chapter/number sets are likewise optional in every form and in batch-add (missing values are stored empty). Batch-add auto-creates missing performers and places, is unlimited in files and time for ADMIN only (reviewers stay capped at 50 files), and shows role-aware copy. Composite controls use `<Field group>` rather than nesting interactive elements inside `<label>`.
- **Modals**: overlay `bg-black/50` + backdrop blur, centered `.panel` with max-height and internal scroll, title + close button, Escape closes, focus trapped, body scroll locked. Destructive confirmations use a red button and restate the exact item name and consequence; for permanent track deletion the action requires explicit confirmation. The correction request modal offers only title, audio type, performer, recording place and recording date, with free-text performers/place and the friendly date input.
- **Toasts**: top/start or bottom-center stack above the player, semantic icon + color (success/danger/info), readable in both locales, auto-dismiss with pause on hover, never sole feedback for destructive/approval actions (state updates remain visible on screen).
- **Tables** (staff): `.table-base` — sticky header on scroll where useful, muted uppercase/small headers start-aligned, row hover `surface2/60`, numeric columns aligned consistently, actions as icon buttons with tooltips; row click never conflicts with inner buttons. Every staff management table is sortable (clickable headers via `StaffTable.tsx`), filterable **by every column** through the `ColumnFilterRow` second header row, which is **hidden by default** behind the `TableFilterToggle` ("Show filters" / "Hide filters" with active count and clear action; page-level search/filter controls collapse with it). Multi-choice fields (status, genre, performer, uploader, format, role, locale, email state, letter, category, precision, city, country, actor, action, entity type, channel, run status) use dropdown selects, never free-text inputs; text columns keep compact text controls, numeric/date columns keep expression/date controls. Composite columns stack their sub-filters; invalid numeric/date input gets a danger outline; the checkbox cell shows a clear-filters icon when any filter is active. Tables are selectable (header + row checkboxes with indeterminate state), and shows a `BulkActionBar` with contextual bulk actions (delete/modify for mutable catalogs; copy/expand/delete-history where appropriate). Filter syntax hints live in each control's tooltip (numbers: `n`, `>n`, `>=n`, `<n`, `<=n`, ranges `a-b`/`a..b`, durations `m:ss`; dates: `YYYY-MM-DD`, `>=`/`<=`/`>`/`<`, `a..b` ranges, `YYYY-MM`/`YYYY` prefixes). Header selection covers the current page; when more rows match, the bulk bar shows **"Select all N matching results"** (Gmail-style) which fetches every matching ID across pages (`include_ids=1`); client-side tables select all filtered rows. Selection is cleared when filters change and kept across pages/sorting. Bulk requests with large selections are chunked to the server's per-request caps (`postInChunks` / `mergeBulkResponses`). Cells allow text selection (`select-text`). Pagination or "load more" with counts. Bulk-selection bars appear pinned above the table when items are selected.

### 6.7 Domain-specific
- **Verification result card**: large verdict banner color-coded (success/danger/muted) with icon, bilingual reason, then structured sections: embedded metadata (bidi-safe), envelope/signature details with `key_id` and truncated signature, computed fingerprints (content + acoustic) with copy buttons, registry match (track link; version only for staff), public key fingerprint. Version numbers are shown only to staff sessions. Technical strings are `dir="ltr"` monospace chips.
- **Mushaf page**: framed parchment sheet (`.mushaf-frame`) with gold hairline, hover ayah highlight (`.ayah-hotspot`), selected ayah (brand fill/stroke), ayahs with recitations (`.ayah-reciters`). Page-turn animation classes `.mushaf-turning-next` / `-prev` with RTL-aware transform origins; side panel shows page surahs, selected ayah text in Amiri Quran, and recitations with "play from ayah" buttons. Ayah hotspots support both legacy point-list polygons (pages 1–2) and path-based polygons (pages 3–604). Swipe and arrow-key navigation respects RTL.
- **Timeline**: horizontal or vertical era rail with grouped cards, zoom controls, date badges (dual calendar), track mini-cards.
- **Map**: rounded-2xl bordered container, Leaflet controls themed via CSS, custom teardrop markers, cluster circles in brand, popup cards with track/place summary and link. `/map?place=<id>` deep-links filter to that place, highlight its marker (`.tb-marker-selected`), zoom/fit to it, open its popup and show a selected-place banner with a clear action.
- **Upload & guest submissions**: `/upload` and `/my-uploads` are available to signed-in users and guests alike (no login redirect). Guests see an optional contact email field and a note that tracking is stored in this browser; the upload form explains that guest status is kept locally and the post-submit flow shows the request among My Uploads. Staff queues label guest submissions «ضيف / Guest» with the optional contact email visible only to staff.
- **Staff review screen**: split view — audio player + waveform + snapshot/metadata on one side, editable form (free-text performers/place, friendly date, tags) and approve/reject decision (reason required for reject) on the other; sticky action bar. Approving an upload returns directly to the Tracks list; the staff upload review shows friendly tag names plus mapped track metadata by audio type, transcript (Whisper), pitch-based maqam suggestions and Quran passage suggestions; the staff lyrics editor highlights the active section during playback and auto-scrolls the list as playback advances.
- **Analytics**: Recharts line/bar/pie cards in `.panel`s, consistent token colors (brand, gold, success, danger, muted series), legends localized, CSV export button; responsive grid.

---

## 7. Motion

- **Library**: Framer Motion for enter/exit transitions (modals, sheets, page sections, staggered card grids) and micro-interactions; CSS for hover lifts, lyric highlighting and page turns.
- **Principles**: motion confirms cause and effect — never delays the task. Durations 150–300 ms for UI feedback, 300–450 ms for overlays/page transitions (Mushaf page turn 380 ms). Easing: ease-out for entrances, ease-in for exits, spring-free defaults (`ease` / cubic-bezier(0.22, 1, 0.36, 1) feel).
- **Signature motions**: card hover lift `-translate-y-1` + `shadow-lift` (300 ms); play button reveals on hover/focus-within; sticky header blur; lyric active-line gold highlight + 1px lift; waveform bars animate height/color; Mushaf perspective page turn; progress/seek updates without animation jank.
- **No motion without purpose**: no parallax on text, no background animation loops, no auto-playing carousels. Animate transform/opacity, not layout properties.
- **Reduced motion**: `@media (prefers-reduced-motion: reduce)` collapses all animation/transition durations to ~0, disables smooth scrolling and card hover transforms; Framer Motion components should also respect `useReducedMotion()` where they move elements. Functionality never depends on animation.

---

## 8. Iconography & imagery

- **Icons**: `lucide-react` outline style, stroke ~1.75–2, sizes 16/18/20/24. Directional icons (arrow-left/right, chevrons, skip) mirror in RTL via logical handling; non-directional icons (play, heart, download, shield, wave, map-pin, moon/sun) never mirror. Decorative icons are `aria-hidden`; icon-only controls carry `aria-label` + `title` in the active locale.
- **Artwork**: square, maximum clarity at 400×400 and 96×96; when no artwork is uploaded, the pipeline generates an optimized 800×800 JPEG cover before signing, featuring the type, title, performer and place on a jewel-tone geometric tile (Pillow BASIC layout + explicit Arabic reshaping with bundled IBM Plex Sans Arabic TTFs, preventing reversed text on Raqm-enabled servers). Uploaded artwork is validated, resized/compressed and served as normalized PNG/JPEG; versioned cover URLs use long-lived immutable caching. Always use `object-cover` with reserved aspect ratio to avoid layout shift, `loading="lazy"` below the fold, and a tinted initial/ornament fallback when missing.
- **Brand mark**: mihrab arch + sound-wave bars in brand teal, gold and soft gold, rendered by the theme-aware `Logo` component with a tight `379 429 1290.5 1189` viewBox (no clipped edges) in the public header/footer, auth shell and staff console. Standalone colored `logo.svg`, `logo-light.svg`, `logo-mono.svg` and `favicon.svg` plus regenerated PWA icons (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) live in `frontend/public/`.
- **Footer credit**: the public footer credits the Tahbeer website to **غوادي** (Arabic) / **Ghawadi** (English), hyperlinked to **https://ghawadi.com**.
- **Patterns**: only as low-contrast ornament (≤16–22% opacity) at the edges/hero; keep text zones clean.

---

## 9. Accessibility

- Target **WCAG 2.2 AA**: verify contrast for body text and interactive states in both themes (muted text on surface is for secondary 12px+ labels; never use muted for essential instructions without an `ink/85` alternative).
- **Semantics first**: one `h1` per page, logical heading levels, `<header>/<nav>/<main>/<aside>/<footer>`, `<article>` for cards, `<button>` for actions, `<a>` for navigation. Landmarks are labelled bilingually.
- **Focus**: visible 2px gold `:focus-visible` outline with offset on all interactive elements; modals/drawers trap focus and restore it on close; skip-to-content link before the header; custom dropdowns/sheets are keyboard operable (Enter/Space/Escape/arrows).
- **Names & states**: all inputs have associated labels; `aria-expanded` on disclosures; `aria-pressed` on toggles (favorites, repeat, shuffle); `aria-live="polite"` for toasts and player track changes; `aria-current="page"` on active nav; progress elements expose `aria-valuemin/max/now/text` with localized time.
- **Targets**: minimum 40×40px on touch (icon buttons are 40px; card play 48px); adequate spacing between adjacent actions.
- **Media**: captions/lyrics are text; no audio autoplay; respect reduced motion; player controls usable with keyboard alone and documented shortcuts.
- **Bilingual screen readers**: `lang` attributes on document and on foreign-language runs (e.g. English technical terms inside Arabic copy can carry `lang="en"` when substantial).

---

## 10. Bilingual copy & content style

- **Voice**: Arabic — clear, respectful Modern Standard Arabic with light classical warmth; short sentences; no slang; Islamic terms kept precise (رواية، مقام، مؤدٍّ، تصنيف، إسناد). English — concise, neutral, scholarly; use transliterated terms sparingly with Arabic in parentheses on first mention (e.g. *maqam*, *riwaya*), then English.
- **Terminology glossary** (use consistently):

| Arabic | English | Meaning |
|---|---|---|
| تلاوة / تلاوات | Recitation / Recitations | Quran recordings |
| نشيد / أناشيد | Nasheed / Nasheeds | Vocal songs |
| حداء | Hidaa | Camel-driving chants |
| أذان | Adhan | Call to prayer |
| دعاء / أدعية | Duaa / Supplications | Invocations |
| حديث / أحاديث | Hadith | Prophetic narrations |
| مؤدٍّ / المؤدون | Performer / Performers | Reciters, munshids, muezzins |
| مقام / مقامات | Maqam / Maqamat | Melodic modes |
| رواية / روايات | Riwaya / Riwayat | Quran recitation transmissions |
| مكان / أماكن | Place / Places | Recording locations |
| مجموعة / مجموعات | Playlist / Playlists | User playlists |
| المفضلة | Favorites | Saved tracks |
| كلمات متزامنة | Synced lyrics | Timed lyric lines |
| توثيق / إثبات | Provenance | Signature + metadata authenticity |
| أصلي | Authentic | Verification verdict |
| معدَّل | Tampered | Verification verdict |
| ليس من تحبير | Not Tahbeer | Verification verdict |
| رفع / رفع تسجيلاً | Upload | Listener or guest contribution |
| تصحيح / تصحيحات | Correction / Corrections | Metadata/lyric issue report |
| ملاحظات | Feedback | Platform feedback |
| لوحة التحكم | Dashboard / Staff console | Staff area |
| القُرّاء / فريق التحرير | Curation team / editors | People who review submissions and edit metadata |

- **Public taxonomy**: only the leaf (most specific) genre is shown publicly (e.g., «تراويح»); full hierarchy paths appear only in the staff taxonomy page. Metadata-form type selectors instead list every genre flat in one level, including base types.
- **Reference & chip display**: Quran refs render via `QuranRefs` as localized chips (e.g. «سورة النمل • الآيات 76–93» or «سورة الإخلاص • كاملة»), never raw `name:from-to` strings anywhere in the UI. Maqam chips show the bare maqam name without a «مقام» prefix. Track pages show the recording place under the performer line as a clickable link to the map filtered and selected for that place.
- **Public version visibility**: recording/envelope version numbers are never shown to public users; they appear only when a staff session is active (track page staff view, staff console, and verification page for staff).
- **Counts & plurals**: use the Arabic count helpers in `lib/format.ts` (`arCount` / `countPhrase`) so agreement is correct (e.g., «5 مقاطع», «3 تسجيلات»); never hardcode singular-only count strings. Surahs are always named (e.g., «سورة الإخلاص»), never referenced by number alone. Use «البيانات المضمّنة» / «embedded metadata» for metadata wording in visible copy.
- **Buttons** are verb-first and concrete: "شغّل الكل" / "Play all", "احفظ التغييرات" / "Save changes", "اعتمد التسجيل" / "Approve upload", "أعد التوليد" / "Regenerate". Destructive verbs are explicit: "احذف نهائياً" / "Delete permanently".
- **Errors**: say what happened, why (if known), and the next action; never expose stack traces or raw English server messages in Arabic UI — map API codes to bilingual copy where possible and show a retry path.
- **Empty states**: friendly, one sentence of context + one primary action ("لا توجد نتائج بعد. جرّب توسيع نطاق البحث أو تصفّح التصنيفات." / "No results yet. Try widening your filters or browse by genre.").
- **Formatting**: Use Western digits `0-9` everywhere via formatter functions (`num`, `compactNum`, `formatDuration`, `formatDate`, `formatDateTime`, `timeAgo`), never hardcode Arabic-Indic digit strings. Use `l(ar, en)` tuples for all static UI copy; both must be present and reviewed. Dates use the dual Gregorian/Umm al-Qura formatter; counts use `num`/`compactNum`.
- **Length**: Arabic and English labels should occupy similar visual weight; avoid truncation in primary buttons; card titles clamp at 2 lines with full text in `title` tooltip. Staff tables may truncate long fields with tooltip/details view.
- **No untranslated leftovers**: test both `ar` and `en` routes for every new screen; include `aria-label`/`title`/placeholder translations in the same change.

---

## 11. Tailwind & CSS implementation notes

- Tokens live in `frontend/tailwind.config.js` (`colors`, `fontFamily`, `boxShadow`, `borderRadius`) backed by `frontend/src/index.css` CSS variables. Prefer semantic utilities (`bg-surface`, `text-muted`, `border-line`, `text-brand`) over raw hex values.
- Component classes (`.panel`, `.btn-*`, `.chip*`, `.badge-*`, `.input`, `.label`, `.kicker`, `.section-title`, `.divider-gold`, `.table-base`, `.skeleton`, `.ltr`, `.rtl`, `.no-scrollbar`, `.safe-bottom`) are defined in `@layer components`; compose with utilities for layout rather than inventing new CSS files.
- Theme-specific values use the `dark:` variant, which is wired to `[data-theme="dark"]` (not only OS preference).
- Any new component must work in: RTL/LTR, light/dark, 360px mobile + 1440px desktop, keyboard-only, and reduced-motion.
