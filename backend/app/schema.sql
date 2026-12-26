-- Tahbeer database schema (SQLite / WAL)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT,
    name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (role IN ('REGISTERED','REVIEWER','ADMIN')),
    locale TEXT NOT NULL DEFAULT 'ar' CHECK (locale IN ('ar','en')),
    theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light','dark','system')),
    playback_speed REAL NOT NULL DEFAULT 1.0,
    phone TEXT,
    notify_inapp INTEGER NOT NULL DEFAULT 1,
    notify_email INTEGER NOT NULL DEFAULT 1,
    notify_sms INTEGER NOT NULL DEFAULT 0,
    email_verified_at TEXT,
    google_sub TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    session_version INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('public','staff')),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    renewed_at TEXT,
    user_agent TEXT,
    ip_hash TEXT,
    revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, kind);

CREATE TABLE IF NOT EXISTS auth_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Taxonomy & reference data
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genres (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    name_en TEXT,
    parent_id TEXT REFERENCES genres(id) ON DELETE RESTRICT,
    path_ar TEXT NOT NULL DEFAULT '',
    path_en TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_genres_name_ar ON genres(name_ar COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_genres_parent ON genres(parent_id);

CREATE TABLE IF NOT EXISTS maqamat (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL UNIQUE,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS riwayat (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL UNIQUE,
    edition TEXT UNIQUE,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS location_categories (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name_en TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS places (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    district_ar TEXT,
    city_ar TEXT NOT NULL,
    city_en TEXT,
    country_ar TEXT NOT NULL,
    country_en TEXT,
    latitude REAL,
    longitude REAL,
    precision TEXT NOT NULL DEFAULT 'exact' CHECK (precision IN ('exact','approximate','city','region')),
    category_id TEXT REFERENCES location_categories(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_places_city ON places(city_ar);
CREATE INDEX IF NOT EXISTS idx_places_country ON places(country_ar);

CREATE TABLE IF NOT EXISTS performers (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name_en TEXT,
    role_label_ar TEXT NOT NULL DEFAULT 'قارئ',
    role_label_en TEXT NOT NULL DEFAULT 'Reciter',
    bio_ar TEXT NOT NULL DEFAULT '',
    bio_en TEXT NOT NULL DEFAULT '',
    photo_path TEXT,
    search_letter TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_performers_letter ON performers(search_letter);

CREATE TABLE IF NOT EXISTS quran_surahs (
    number INTEGER PRIMARY KEY,
    name_ar TEXT NOT NULL,
    name_en TEXT NOT NULL,
    name_en_translation TEXT,
    ayah_count INTEGER NOT NULL,
    revelation_type TEXT,
    page_start INTEGER
);

CREATE TABLE IF NOT EXISTS quran_ayahs (
    surah INTEGER NOT NULL,
    ayah INTEGER NOT NULL,
    text_uthmani TEXT NOT NULL,
    text_simple TEXT NOT NULL,
    page INTEGER NOT NULL,
    juz INTEGER NOT NULL,
    sajda INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (surah, ayah)
);
CREATE INDEX IF NOT EXISTS idx_quran_ayahs_page ON quran_ayahs(page);

CREATE TABLE IF NOT EXISTS hadith_corpora (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    name_en TEXT,
    description_ar TEXT NOT NULL DEFAULT '',
    description_en TEXT NOT NULL DEFAULT '',
    source_url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hadith_entries (
    id TEXT PRIMARY KEY,
    corpus_id TEXT NOT NULL REFERENCES hadith_corpora(id) ON DELETE CASCADE,
    book_ar TEXT NOT NULL,
    book_en TEXT,
    chapter_ar TEXT NOT NULL,
    chapter_en TEXT,
    number INTEGER NOT NULL,
    text_ar TEXT NOT NULL,
    reference TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hadith_entries_corpus ON hadith_entries(corpus_id, book_ar, chapter_ar, number);

-- ---------------------------------------------------------------------------
-- Tracks, lyrics, provenance
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    genre_id TEXT NOT NULL REFERENCES genres(id) ON DELETE RESTRICT,
    place_id TEXT REFERENCES places(id) ON DELETE SET NULL,
    location_category_id TEXT REFERENCES location_categories(id) ON DELETE SET NULL,
    place_display TEXT NOT NULL DEFAULT '',
    maqamat_json TEXT NOT NULL DEFAULT '[]',
    lyricists_json TEXT NOT NULL DEFAULT '[]',
    subtitle_ref TEXT NOT NULL DEFAULT '',
    riwaya_or_conductor TEXT NOT NULL DEFAULT '',
    riwaya_id TEXT REFERENCES riwayat(id) ON DELETE SET NULL,
    hadith_book TEXT,
    recording_year INTEGER,
    recording_month INTEGER,
    recording_day INTEGER,
    recording_precision TEXT NOT NULL DEFAULT '' CHECK (recording_precision IN ('','year','month','day')),
    recording_date TEXT NOT NULL DEFAULT '',
    quran_refs_json TEXT NOT NULL DEFAULT '[]',
    version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PROCESSING','READY','FAILED')),
    failure_reason TEXT,
    duration_sec REAL NOT NULL DEFAULT 0,
    bitrate INTEGER,
    sample_rate INTEGER,
    channels INTEGER,
    format TEXT,
    audio_codec TEXT,
    file_size INTEGER,
    master_path TEXT,
    hls_dir TEXT,
    waveform_path TEXT,
    artwork_path TEXT,
    artwork_mime TEXT,
    artwork_sha256 TEXT,
    artwork_source_url TEXT,
    content_fingerprint TEXT,
    acoustic_fingerprint TEXT,
    original_tags_json TEXT,
    probe_json TEXT,
    suggestions_json TEXT,
    play_count INTEGER NOT NULL DEFAULT 0,
    trending_score REAL NOT NULL DEFAULT 0,
    auto_lyrics INTEGER NOT NULL DEFAULT 1,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    upload_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    published_at TEXT,
    processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tracks_status ON tracks(status);
CREATE INDEX IF NOT EXISTS idx_tracks_genre ON tracks(genre_id);
CREATE INDEX IF NOT EXISTS idx_tracks_place ON tracks(place_id);
CREATE INDEX IF NOT EXISTS idx_tracks_year ON tracks(recording_year);
CREATE INDEX IF NOT EXISTS idx_tracks_fingerprint ON tracks(content_fingerprint);
CREATE INDEX IF NOT EXISTS idx_tracks_acoustic ON tracks(acoustic_fingerprint);

CREATE TABLE IF NOT EXISTS track_performers (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    performer_id TEXT NOT NULL REFERENCES performers(id) ON DELETE RESTRICT,
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (track_id, performer_id)
);
CREATE INDEX IF NOT EXISTS idx_track_performers_performer ON track_performers(performer_id);

CREATE TABLE IF NOT EXISTS track_tags (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (track_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_track_tags_tag ON track_tags(tag);

CREATE TABLE IF NOT EXISTS track_quran_ayahs (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    surah INTEGER NOT NULL,
    ayah INTEGER NOT NULL,
    PRIMARY KEY (track_id, surah, ayah)
);
CREATE INDEX IF NOT EXISTS idx_tqa_surah_ayah ON track_quran_ayahs(surah, ayah);

CREATE TABLE IF NOT EXISTS track_hadith_entries (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    book TEXT NOT NULL,
    chapter TEXT NOT NULL,
    number INTEGER NOT NULL,
    PRIMARY KEY (track_id, book, chapter, number)
);
CREATE INDEX IF NOT EXISTS idx_tha_book ON track_hadith_entries(book, chapter, number);

CREATE TABLE IF NOT EXISTS track_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    change_kind TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_track_versions_track ON track_versions(track_id, version);

CREATE TABLE IF NOT EXISTS lyrics (
    track_id TEXT PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','APPROVED')),
    source TEXT NOT NULL DEFAULT 'auto',
    generated_at TEXT,
    approved_at TEXT,
    approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lyric_segments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id TEXT NOT NULL REFERENCES lyrics(track_id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    text TEXT NOT NULL,
    surah INTEGER,
    ayah INTEGER,
    chapter TEXT,
    hadith_number INTEGER,
    confidence REAL,
    source TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lyric_segments_track ON lyric_segments(track_id, idx);

CREATE TABLE IF NOT EXISTS provenance_registry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id TEXT NOT NULL,
    track_version INTEGER NOT NULL,
    content_fingerprint TEXT NOT NULL,
    acoustic_fingerprint TEXT,
    signed_digest TEXT NOT NULL,
    signature TEXT NOT NULL,
    key_id TEXT NOT NULL,
    envelope_json TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'master',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_registry_content_fp ON provenance_registry(content_fingerprint);
CREATE INDEX IF NOT EXISTS idx_registry_acoustic_fp ON provenance_registry(acoustic_fingerprint);
CREATE INDEX IF NOT EXISTS idx_registry_track ON provenance_registry(track_id, track_version);

CREATE TABLE IF NOT EXISTS download_copies (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL,
    track_version INTEGER NOT NULL,
    has_private_tags INTEGER NOT NULL DEFAULT 0,
    private_hash TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','PROCESSING','READY','FAILED')),
    path TEXT,
    filename TEXT,
    mime TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    ready_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_download_copies_user_track ON download_copies(user_id, track_id, status);

-- ---------------------------------------------------------------------------
-- Uploads, corrections, feedback, CMS
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS upload_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
    contact_email TEXT,
    access_token_hash TEXT,
    title TEXT NOT NULL,
    genre_id TEXT REFERENCES genres(id) ON DELETE SET NULL,
    performer_ids_json TEXT NOT NULL DEFAULT '[]',
    place_id TEXT REFERENCES places(id) ON DELETE SET NULL,
    recording_year INTEGER,
    recording_month INTEGER,
    recording_day INTEGER,
    recording_precision TEXT NOT NULL DEFAULT '',
    lyricists_json TEXT NOT NULL DEFAULT '[]',
    hadith_book TEXT,
    artwork_path TEXT,
    artwork_mime TEXT,
    original_filename TEXT,
    file_path TEXT,
    file_size INTEGER NOT NULL DEFAULT 0,
    real_format TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
    analysis_status TEXT NOT NULL DEFAULT 'QUEUED',
    analysis_json TEXT,
    suggestions_json TEXT,
    rejection_reason TEXT,
    track_id TEXT,
    submitted_notes TEXT,
    reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uploads_status ON upload_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_uploads_user ON upload_requests(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_uploads_token ON upload_requests(access_token_hash);

CREATE TABLE IF NOT EXISTS corrections (
    id TEXT PRIMARY KEY,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
    contact_email TEXT,
    contact_phone TEXT,
    proposed_json TEXT NOT NULL DEFAULT '{}',
    rationale TEXT NOT NULL DEFAULT '',
    evidence_text TEXT,
    evidence_path TEXT,
    evidence_filename TEXT,
    evidence_mime TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
    access_token_hash TEXT,
    reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TEXT,
    review_note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_corrections_status ON corrections(status, created_at);
CREATE INDEX IF NOT EXISTS idx_corrections_user ON corrections(user_id);

CREATE TABLE IF NOT EXISTS correction_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    correction_id TEXT NOT NULL REFERENCES corrections(id) ON DELETE CASCADE,
    actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    actor_label TEXT NOT NULL DEFAULT 'system',
    actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
    action TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_correction_events ON correction_events(correction_id, created_at);

CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    contact_email TEXT,
    contact_phone TEXT,
    access_token_hash TEXT,
    kind TEXT NOT NULL DEFAULT 'suggestion' CHECK (kind IN ('issue','suggestion')),
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','IN_REVIEW','RESOLVED','CLOSED')),
    admin_response TEXT,
    responded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    responded_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status, created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback(user_id);

CREATE TABLE IF NOT EXISTS curated_sections (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    name_en TEXT,
    description_ar TEXT NOT NULL DEFAULT '',
    description_en TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'editors_picks' CHECK (kind IN ('editors_picks','hijri_seasonal','collection')),
    starts_at TEXT,
    ends_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS curated_section_items (
    section_id TEXT NOT NULL REFERENCES curated_sections(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    note_ar TEXT,
    note_en TEXT,
    PRIMARY KEY (section_id, track_id)
);

-- ---------------------------------------------------------------------------
-- Library (private to each listener)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS favorites (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, track_id)
);

CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playlists_user ON playlists(user_id, position);

CREATE TABLE IF NOT EXISTS playlist_items (
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    PRIMARY KEY (playlist_id, track_id)
);

CREATE TABLE IF NOT EXISTS ratings (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, track_id)
);

CREATE TABLE IF NOT EXISTS comments (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, track_id)
);

-- ---------------------------------------------------------------------------
-- Notifications & delivery outbox
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title_ar TEXT NOT NULL,
    title_en TEXT NOT NULL,
    body_ar TEXT NOT NULL DEFAULT '',
    body_en TEXT NOT NULL DEFAULT '',
    link TEXT,
    read_at TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_at, created_at);

CREATE TABLE IF NOT EXISTS notification_outbox (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL CHECK (channel IN ('email','sms')),
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    notification_id TEXT,
    status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','SENT','SKIPPED','FAILED')),
    error TEXT,
    created_at TEXT NOT NULL,
    sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON notification_outbox(status, created_at);

-- ---------------------------------------------------------------------------
-- Listening, recommendations, analytics
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS listen_sessions (
    id TEXT PRIMARY KEY,
    track_id TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    visitor_pseudo TEXT,
    counted_play INTEGER NOT NULL DEFAULT 0,
    total_seconds REAL NOT NULL DEFAULT 0,
    last_position REAL NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_listen_sessions_track ON listen_sessions(track_id, created_at);

CREATE TABLE IF NOT EXISTS listening_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    visitor_pseudo TEXT,
    delta_seconds REAL NOT NULL DEFAULT 0,
    position REAL NOT NULL DEFAULT 0,
    duration REAL NOT NULL DEFAULT 0,
    completion REAL NOT NULL DEFAULT 0,
    counted_play INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_listening_events_track ON listening_events(track_id, created_at);
CREATE INDEX IF NOT EXISTS idx_listening_events_user ON listening_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS recommendations (
    user_key TEXT NOT NULL,
    track_id TEXT NOT NULL,
    score REAL NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    explanation_ar TEXT NOT NULL DEFAULT '',
    explanation_en TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_key, track_id)
);
CREATE INDEX IF NOT EXISTS idx_recommendations_user ON recommendations(user_key, position);

CREATE TABLE IF NOT EXISTS recommendation_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'RUNNING',
    users_count INTEGER NOT NULL DEFAULT 0,
    items_count INTEGER NOT NULL DEFAULT 0,
    detail TEXT
);

CREATE TABLE IF NOT EXISTS analytics_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    surface TEXT NOT NULL DEFAULT 'public',
    path TEXT NOT NULL DEFAULT '',
    user_pseudo TEXT,
    visitor_pseudo TEXT,
    track_id TEXT,
    meta_json TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events(created_at, name);
CREATE INDEX IF NOT EXISTS idx_analytics_path ON analytics_events(path);

CREATE TABLE IF NOT EXISTS error_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fingerprint TEXT NOT NULL UNIQUE,
    surface TEXT NOT NULL DEFAULT 'public',
    error_type TEXT NOT NULL DEFAULT 'Error',
    message TEXT NOT NULL DEFAULT '',
    route TEXT NOT NULL DEFAULT '',
    stack TEXT NOT NULL DEFAULT '',
    count INTEGER NOT NULL DEFAULT 1,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    resolved_at TEXT,
    resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_error_groups_surface ON error_groups(surface, resolved_at, last_seen);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    actor_label TEXT NOT NULL DEFAULT 'system',
    actor_role TEXT NOT NULL DEFAULT 'SYSTEM',
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id TEXT,
    summary TEXT NOT NULL DEFAULT '',
    before_json TEXT,
    after_json TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_log(actor_id);

-- ---------------------------------------------------------------------------
-- Jobs & worker
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','DONE','FAILED')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    run_at TEXT NOT NULL,
    locked_at TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status, run_at);

CREATE TABLE IF NOT EXISTS worker_heartbeat (
    name TEXT PRIMARY KEY,
    last_seen TEXT NOT NULL,
    detail TEXT
);

-- ---------------------------------------------------------------------------
-- Search catalog (FTS5). Rebuildable from the system of record.
-- ---------------------------------------------------------------------------
CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
    track_id UNINDEXED,
    status UNINDEXED,
    all_text,
    tokenize = 'unicode61 remove_diacritics 2'
);
