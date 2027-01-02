"""First-run seeding: taxonomy, Quran + Hadith reference data, places,
performers, staff/demo accounts, curated sections and the demo catalog."""
from __future__ import annotations

import json
import logging
import os
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

from hijridate import Gregorian, Hijri

from .config import settings
from .db import audit, db, get_setting, j, new_id, now_iso, one, rows, scalar, set_setting
from .jobs import enqueue_job
from .lyrics_align import align_units_with_breaths, build_adhan_phrases
from .media import voiced_intervals
from .security import hash_password
from .tagging import content_fingerprint
from .track_service import (
    APPROVED_MAQAMAT,
    create_track_row,
    refresh_genre_paths,
    resolve_track_payload,
)
from .utils import iso, now_utc, strip_diacritics

log = logging.getLogger("tahbeer.seed")

HIJRI_MONTHS = [
    ("محرم", "Muharram"), ("صفر", "Safar"), ("ربيع الأول", "Rabi al-Awwal"), ("ربيع الآخر", "Rabi al-Thani"),
    ("جمادى الأولى", "Jumada al-Ula"), ("جمادى الآخرة", "Jumada al-Akhirah"), ("رجب", "Rajab"), ("شعبان", "Sha'ban"),
    ("رمضان", "Ramadan"), ("شوال", "Shawwal"), ("ذو القعدة", "Dhu al-Qi'dah"), ("ذو الحجة", "Dhu al-Hijjah"),
]

GENRES = [
    ("recitations", "تلاوات", "Recitations", None),
    ("prayers", "صلوات", "Prayers", "recitations"),
    ("fajr", "فجريات", "Fajr", "prayers"),
    ("maghrib", "مغربيات", "Maghrib", "prayers"),
    ("isha", "عشائيات", "Isha", "prayers"),
    ("jumuah", "صلوات جمعة", "Jumu'ah", "prayers"),
    ("taraweeh", "تراويح", "Taraweeh", "prayers"),
    ("tahajjud", "تهجد", "Tahajjud", "prayers"),
    ("events", "تلاوات المحافل", "Events", "recitations"),
    ("gatherings", "تلاوات المجالس", "Gatherings", "recitations"),
    ("studio", "تلاوات الاستوديو", "Studio", "recitations"),
    ("personal", "تلاوات الخلوات", "Personal", "recitations"),
    ("hadith", "أحاديث", "Hadith", None),
    ("adhan", "أذان", "Adhan", None),
    ("nasheeds", "أناشيد", "Nasheeds", None),
    ("hidaa", "حِدَاء", "Hidaa", None),
    ("duaa", "أدعية", "Duaa", None),
]

RIWAYAT = [
    ("hafs", "حفص عن عاصم", "hafs-kfqc"),
    ("shubah", "شعبة عن عاصم", "shubah-kfqc"),
    ("qalun", "قالون عن نافع", "qalon-kfqc"),
    ("warsh", "ورش عن نافع", "warsh-kfqc"),
    ("bazzi", "البزي عن ابن كثير", None),
    ("qunbul", "قنبل عن ابن كثير", None),
    ("douri", "الدوري عن أبي عمرو", "douri-kfqc"),
    ("susi", "السوسي عن أبي عمرو", None),
    ("hisham", "هشام عن ابن عامر", None),
    ("ibn_dhakwan", "ابن ذكوان عن ابن عامر", None),
    ("khalaf_hamza", "خلف عن حمزة", None),
    ("khallad", "خلاد عن حمزة", None),
    ("abu_alharith", "أبو الحارث عن الكسائي", None),
    ("douri_kisai", "الدوري عن الكسائي", None),
    ("ibn_wardan", "ابن وردان عن أبي جعفر", None),
    ("ibn_jammaz", "ابن جماز عن أبي جعفر", None),
    ("ruways", "رويس عن يعقوب", None),
    ("rawh", "روح عن يعقوب", None),
    ("ishaq", "إسحاق عن خلف العاشر", None),
    ("idris", "إدريس عن خلف العاشر", None),
]

LOCATION_CATEGORIES = [
    ("holy-mosques", "الحرمين الشريفين", "The Two Holy Mosques"),
    ("historic-mosques", "مساجد تاريخية", "Historic Mosques"),
    ("mosques", "مساجد", "Mosques"),
    ("studios", "استوديوهات", "Studios"),
    ("radio-studios", "استوديوهات إذاعية", "Radio Studios"),
    ("heritage-sites", "مواقع تراثية", "Heritage Sites"),
    ("hadith-halls", "مدارس ودار الحديث", "Hadith Schools"),
]

PLACES = [
    ("makkah-haram", "المسجد الحرام", None, "مكة المكرمة", "Makkah", "السعودية", "Saudi Arabia", 21.4225, 39.8262, "exact", "holy-mosques"),
    ("madinah-masjid", "المسجد النبوي", None, "المدينة المنورة", "Madinah", "السعودية", "Saudi Arabia", 24.4686, 39.6142, "exact", "holy-mosques"),
    ("quba-mosque", "مسجد قباء", None, "المدينة المنورة", "Madinah", "السعودية", "Saudi Arabia", 24.4392, 39.6172, "exact", "mosques"),
    ("ala-wadi", "صحراء العلا", "وادي القرى", "العلا", "AlUla", "السعودية", "Saudi Arabia", 26.6047, 37.9236, "approximate", "heritage-sites"),
    ("riyadh-studio", "استوديو تحبير الصوتي", "حي الملقا", "الرياض", "Riyadh", "السعودية", "Saudi Arabia", 24.7749, 46.6063, "exact", "studios"),
    ("jeddah-studio", "استوديو المدينة للإنتاج", "حي الروضة", "جدة", "Jeddah", "السعودية", "Saudi Arabia", 21.5665, 39.1598, "approximate", "studios"),
    ("cairo-radio", "استوديو الإذاعة المصرية", None, "القاهرة", "Cairo", "مصر", "Egypt", 30.0444, 31.2357, "city", "radio-studios"),
    ("cairo-sayyida", "مسجد السيدة زينب", None, "القاهرة", "Cairo", "مصر", "Egypt", 30.0319, 31.2423, "approximate", "historic-mosques"),
    ("riyadh-dar", "دار الحديث", None, "الرياض", "Riyadh", "السعودية", "Saudi Arabia", 24.6877, 46.7219, "approximate", "hadith-halls"),
    ("riyadh-jamia", "جامع الملك فهد", None, "الرياض", "Riyadh", "السعودية", "Saudi Arabia", 24.7367, 46.6242, "approximate", "mosques"),
    ("amman-studio", "استوديو عمّان للصوت", None, "عمّان", "Amman", "الأردن", "Jordan", 31.9539, 35.9106, "approximate", "studios"),
    ("dubai-studio", "استوديو الخليج", None, "دبي", "Dubai", "الإمارات", "United Arab Emirates", 25.2048, 55.2708, "approximate", "studios"),
    ("istanbul-mosque", "مسجد السلطان أحمد", None, "إسطنبول", "Istanbul", "تركيا", "Türkiye", 41.0054, 28.9768, "approximate", "historic-mosques"),
    ("london-center", "المركز الإسلامي", None, "لندن", "London", "بريطانيا", "United Kingdom", 51.5171, -0.1645, "approximate", "mosques"),
]

PERFORMERS = [
    ("mishary", "مشاري راشد العفاسي", "Mishary Rashid Alafasy", "قارئ", "Reciter", "قارئ كويتي، يجمع بين التلاوة الخاشعة وإمامة المسجد الكبير في الكويت، وله تسجيلات عديدة في التراويح والاستوديو.", "Kuwaiti reciter known for his tender Quran recitation, Taraweeh recordings and studio releases."),
    ("husary", "محمود خليل الحصري", "Mahmoud Khalil Al-Husary", "قارئ", "Reciter", "شيخ القراء المصري (1917–1980)، صاحب مدرسة متقنة في التجويد والوقف والابتداء، وله تسجيلات إذاعية خالدة.", "Egyptian master of Quran recitation (1917–1980), renowned for precise tajweed and timeless radio recordings."),
    ("abdulbasit", "عبد الباسط عبد الصمد", "Abdul Basit Abdus Samad", "قارئ", "Reciter", "قارئ مصري (1927–1988) لُقّب بصوت القرآن، اشتهرت تلاواته في المحافل والمآتم بجمال الأداء وطول النفس.", "Egyptian reciter (1927–1988) celebrated for his powerful breath control and iconic event recitations."),
    ("maher", "ماهر المعيقلي", "Maher Al Muaiqly", "قارئ", "Reciter", "قارئ سعودي وإمام المسجد الحرام، يتميز بصوت هادئ مؤثر في التراويح والتهجد.", "Saudi reciter and imam of the Grand Mosque in Makkah, known for calm, moving Taraweeh recitation."),
    ("sudais", "عبد الرحمن السديس", "Abdul Rahman Al-Sudais", "قارئ", "Reciter", "قارئ سعودي وإمام وخطيب المسجد الحرام، قدم تسجيلات واسعة في التراويح والتهجد.", "Saudi reciter and imam of the Grand Mosque, with widely listened Taraweeh and Tahajjud recordings."),
    ("abdulrahman_salim", "المنشد عبد الرحمن السالم", "Abdulrahman Al-Salim", "منشد", "Nasheed artist", "منشد يقدم الأناشيد الدينية والمدائح النبوية بألحان هادئة وإلقاء واضح.", "Nasheed artist performing devotional songs and prophetic praises with calm melodies."),
    ("ansheed_team", "فرقة أناشيد المدينة", "Madinah Nasheed Ensemble", "فرقة إنشاد", "Nasheed ensemble", "فرقة إنشاد جماعية تهتم بالأناشيد التراثية والمدائح النبوية بإيقاعات خفيفة.", "A nasheed ensemble focused on traditional devotional songs and prophetic praises."),
    ("salem_harbi", "سالم الحربي", "Salem Al-Harbi", "حادٍ", "Hidaa chanter", "حادي يحيي فن الحداء العربي الأصيل بأهازيجه على الإبل والترحال.", "Traditional hidaa chanter keeping alive the camel-driver chants of the Arabian desert."),
    ("salem_muezzin", "الشيخ عبد الله بن سالم", "Sheikh Abdullah bin Salem", "مؤذن", "Muezzin", "مؤذن يتميز بأذان على مقام الحجاز وترتيل واضح يملأ جنبات المسجد.", "Muezzin known for clear Hijaz adhan and resonant, measured phrasing."),
    ("abdullah_salem", "الشيخ عبد الله السالم", "Sheikh Abdullah Al-Salem", "داعٍ", "Supplicant", "داعٍ يقرأ الأدعية المأثورة بتأنٍّ وإخلاص، وله تسجيلات في دعاء القنوت والسفر.", "Supplicant reciting traditional duas with contemplation, including Qunut and travel supplications."),
    ("salih_omari", "الشيخ صالح العمري", "Sheikh Salih Al-Omari", "محدث", "Hadith reciter", "محدث يقرأ الأحاديث النبوية برواية مضبوطة وإلقاء تربوي ميسر.", "Hadith reciter presenting prophetic traditions with careful narration and clarity."),
]


def _today_hijri():
    today = now_utc().date()
    return Gregorian(today.year, today.month, today.day).to_hijri()


def _hijri_month_window(year: int, month: int) -> tuple[datetime, datetime]:
    start_g = Hijri(year, month, 1).to_gregorian()
    ny, nm = (year + 1, 1) if month == 12 else (year, month + 1)
    end_g = Hijri(ny, nm, 1).to_gregorian()
    start = datetime(start_g.year, start_g.month, start_g.day, tzinfo=timezone.utc)
    end = datetime(end_g.year, end_g.month, end_g.day, tzinfo=timezone.utc)
    return start, end


def _performer_letter(name: str) -> str:
    tokens = (name or "").split()
    honorifics = {"الشيخ", "المنشد", "القارئ", "الحاج", "الدكتور", "المهندس"}
    idx = 0
    while idx < len(tokens) - 1 and tokens[idx] in honorifics:
        idx += 1
    word = strip_diacritics(tokens[idx]) if tokens else ""
    if word.startswith("ال") and len(word) > 2:
        word = word[2:]
    if word[:1] in ("أ", "إ", "آ", "ٱ"):
        word = "ا" + word[1:]
    return word[:1] or "ا"


def seed_settings(conn) -> None:
    defaults = {
        "analytics_retention_days": 90,
        "errors_retention_days": 90,
        "audit_retention_days": 730,
        "listening_retention_days": 365,
        "download_copy_days": 7,
        "trending_window_days": 14,
        "rec_source_co_listening": True,
        "rec_source_content": True,
        "rec_source_trending": True,
        "recs_ttl_hours": 6,
        "lyrics_auto_generate": True,
        "upload_max_mb": settings.max_upload_mb,
        "verify_max_mb": settings.max_verify_mb,
        "download_ttl_minutes": settings.download_link_ttl_minutes,
        "max_batch_add_files": settings.max_batch_files,
        "max_section_items": settings.max_section_items,
        "max_playlist_items": settings.max_playlist_items,
        "site_name_ar": "تحبير",
        "site_name_en": "Tahbeer",
    }
    now = now_iso()
    for k, v in defaults.items():
        existing = one(conn, "SELECT key FROM system_settings WHERE key = ?", (k,))
        if not existing:
            conn.execute("INSERT INTO system_settings(key, value, updated_at) VALUES (?,?,?)", (k, j(v), now))


def seed_taxonomy(conn) -> None:
    now = now_iso()
    for i, name in enumerate(APPROVED_MAQAMAT):
        conn.execute("INSERT OR IGNORE INTO maqamat(id, name_ar, position) VALUES (?,?,?)", (f"maqam-{i + 1}", name, i))
    for i, (gid, name_ar, name_en, parent) in enumerate(GENRES):
        conn.execute(
            "INSERT OR IGNORE INTO genres(id, name_ar, name_en, parent_id, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
            (gid, name_ar, name_en, parent, i, now, now),
        )
    for i, (rid, name_ar, edition) in enumerate(RIWAYAT):
        conn.execute("INSERT OR IGNORE INTO riwayat(id, name_ar, edition, position) VALUES (?,?,?,?)", (rid, name_ar, edition, i))
        conn.execute("UPDATE riwayat SET name_ar = ?, position = ? WHERE id = ?", (name_ar, i, rid))
    refresh_genre_paths(conn)


def seed_quran(conn) -> None:
    if scalar(conn, "SELECT COUNT(*) FROM quran_surahs", default=0) >= 114:
        return
    path = settings.seed_assets_dir / "quran-uthmani.json"
    if not path.exists():
        log.warning("Quran reference JSON not found at %s", path)
        return
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    surahs = data["data"]["surahs"]
    conn.execute("DELETE FROM quran_ayahs")
    conn.execute("DELETE FROM quran_surahs")
    ayah_rows = []
    for s in surahs:
        raw_name = strip_diacritics(s["name"]).replace("ٱ", "ا").strip()
        if raw_name.startswith("سورة "):
            raw_name = raw_name[len("سورة "):].strip()
        page_start = int((s["ayahs"][0].get("page") if s["ayahs"] else 1) or 1)
        ayah_count = len(s["ayahs"])
        conn.execute(
            "INSERT INTO quran_surahs(number, name_ar, name_en, name_en_translation, ayah_count, revelation_type, page_start) VALUES (?,?,?,?,?,?,?)",
            (int(s["number"]), raw_name, s["englishName"], s.get("englishNameTranslation") or "", ayah_count, s.get("revelationType") or "", page_start),
        )
        for a in s["ayahs"]:
            text_u = (a.get("text") or "").lstrip("\ufeff")
            from .utils import normalize_arabic
            ayah_rows.append((
                int(s["number"]), int(a["numberInSurah"]), text_u, normalize_arabic(text_u),
                int(a.get("page") or page_start), int(a.get("juz") or 1), 1 if a.get("sajda") else 0,
            ))
    conn.executemany(
        "INSERT INTO quran_ayahs(surah, ayah, text_uthmani, text_simple, page, juz, sajda) VALUES (?,?,?,?,?,?,?)",
        ayah_rows,
    )
    log.info("seeded %d Quran ayahs across 114 surahs", len(ayah_rows))


HADITH_CORPUS = {
    "id": "nawawi-selected",
    "name_ar": "مختارات من الأربعين النووية",
    "name_en": "Selections from Al-Nawawi's Forty Hadith",
    "description_ar": "أربعة أحاديث مختارة من الأربعين النووية، معزوة إلى كتبها وأبوابها الاصطلاحية لتسهيل البحث والفهرسة.",
    "description_en": "Four selected hadiths from Al-Nawawi's Forty, assigned to standard book/chapter labels for browsing and alignment.",
    "source_url": "https://sunnah.com/nawawi40",
    "entries": [
        {
            "id": "nawawi-1", "book_ar": "كتاب الإيمان", "book_en": "Book of Faith", "chapter_ar": "باب الأعمال بالنية", "chapter_en": "Chapter: Deeds are by Intentions", "number": 1,
            "text_ar": "عَنْ أَمِيرِ الْمُؤْمِنِينَ أَبِي حَفْصٍ عُمَرَ بْنِ الْخَطَّابِ رَضِيَ اللَّهُ عَنْهُ قَالَ: سَمِعْتُ رَسُولَ اللَّهِ ﷺ يَقُولُ: إِنَّمَا الْأَعْمَالُ بِالنِّيَّاتِ، وَإِنَّمَا لِكُلِّ امْرِئٍ مَا نَوَى، فَمَنْ كَانَتْ هِجْرَتُهُ إِلَى اللَّهِ وَرَسُولِهِ فَهِجْرَتُهُ إِلَى اللَّهِ وَرَسُولِهِ، وَمَنْ كَانَتْ هِجْرَتُهُ إِلَى دُنْيَا يُصِيبُهَا أَوِ امْرَأَةٍ يَنْكِحُهَا فَهِجْرَتُهُ إِلَى مَا هَاجَرَ إِلَيْهِ. رَوَاهُ الْبُخَارِيُّ وَمُسْلِمٌ.",
            "reference": "صحيح البخاري 1، صحيح مسلم 1907",
        },
        {
            "id": "nawawi-2", "book_ar": "كتاب الإيمان", "book_en": "Book of Faith", "chapter_ar": "باب النصيحة", "chapter_en": "Chapter: Sincerity and Good Counsel", "number": 2,
            "text_ar": "عَنْ أَبِي رُقَيَّةَ تَمِيمِ بْنِ أَوْسٍ الدَّارِيِّ رَضِيَ اللَّهُ عَنْهُ أَنَّ النَّبِيَّ ﷺ قَالَ: الدِّينُ النَّصِيحَةُ، قُلْنَا: لِمَنْ؟ قَالَ: لِلَّهِ وَلِكِتَابِهِ وَلِرَسُولِهِ وَلِأَئِمَّةِ الْمُسْلِمِينَ وَعَامَّتِهِمْ. رَوَاهُ مُسْلِمٌ.",
            "reference": "صحيح مسلم 55",
        },
        {
            "id": "nawawi-3", "book_ar": "كتاب الآداب", "book_en": "Book of Manners", "chapter_ar": "باب حفظ اللسان", "chapter_en": "Chapter: Guarding the Tongue", "number": 3,
            "text_ar": "عَنْ أَبِي هُرَيْرَةَ رَضِيَ اللَّهُ عَنْهُ أَنَّ رَسُولَ اللَّهِ ﷺ قَالَ: مَنْ كَانَ يُؤْمِنُ بِاللَّهِ وَالْيَوْمِ الْآخِرِ فَلْيَقُلْ خَيْرًا أَوْ لِيَصْمُتْ، وَمَنْ كَانَ يُؤْمِنُ بِاللَّهِ وَالْيَوْمِ الْآخِرِ فَلْيُكْرِمْ جَارَهُ، وَمَنْ كَانَ يُؤْمِنُ بِاللَّهِ وَالْيَوْمِ الْآخِرِ فَلْيُكْرِمْ ضَيْفَهُ. رَوَاهُ الْبُخَارِيُّ وَمُسْلِمٌ.",
            "reference": "صحيح البخاري 6018، صحيح مسلم 47",
        },
        {
            "id": "nawawi-4", "book_ar": "كتاب الآداب", "book_en": "Book of Manners", "chapter_ar": "باب لا ضرر ولا ضرار", "chapter_en": "Chapter: No Harm and No Retaliation", "number": 4,
            "text_ar": "عَنْ أَبِي سَعِيدٍ سَعْدِ بْنِ مَالِكِ بْنِ سِنَانٍ الْخُدْرِيِّ رَضِيَ اللَّهُ عَنْهُ أَنَّ رَسُولَ اللَّهِ ﷺ قَالَ: لَا ضَرَرَ وَلَا ضِرَارَ. حَدِيثٌ حَسَنٌ، رَوَاهُ ابْنُ مَاجَهْ وَالدَّارَقُطْنِيُّ.",
            "reference": "سنن ابن ماجه 2341",
        },
    ],
}


def seed_hadith(conn) -> None:
    if scalar(conn, "SELECT COUNT(*) FROM hadith_corpora", default=0) > 0:
        return
    now = now_iso()
    c = HADITH_CORPUS
    conn.execute(
        "INSERT INTO hadith_corpora(id, name_ar, name_en, description_ar, description_en, source_url, enabled, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
        (c["id"], c["name_ar"], c["name_en"], c["description_ar"], c["description_en"], c["source_url"], 1, now, now),
    )
    for i, e in enumerate(c["entries"]):
        conn.execute(
            "INSERT INTO hadith_entries(id, corpus_id, book_ar, book_en, chapter_ar, chapter_en, number, text_ar, reference, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (e["id"], c["id"], e["book_ar"], e["book_en"], e["chapter_ar"], e["chapter_en"], e["number"], e["text_ar"], e["reference"], i, now, now),
        )


def seed_places_and_people(conn) -> None:
    now = now_iso()
    for cid, ar, en in LOCATION_CATEGORIES:
        conn.execute("INSERT OR IGNORE INTO location_categories(id, name_ar, name_en, created_at, updated_at) VALUES (?,?,?,?,?)", (cid, ar, en, now, now))
    for p in PLACES:
        conn.execute(
            "INSERT OR IGNORE INTO places(id, name_ar, district_ar, city_ar, city_en, country_ar, country_en, latitude, longitude, precision, category_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9], p[10], now, now),
        )
    for p in PERFORMERS:
        conn.execute(
            "INSERT OR IGNORE INTO performers(id, name_ar, name_en, role_label_ar, role_label_en, bio_ar, bio_en, search_letter, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (p[0], p[1], p[2], p[3], p[4], p[5], p[6], _performer_letter(p[1]), now, now),
        )


def seed_users(conn) -> dict[str, str]:
    now = now_iso()
    wanted = [
        (settings.default_admin_email, settings.default_admin_password, "مدير تحبير", "ADMIN", "ar"),
        ("reviewer@tahbeer.local", "TahbeerReview!2026", "سارة القحطاني", "REVIEWER", "ar"),
        ("listener@tahbeer.local", "TahbeerList!2026", "نورة العتيبي", "REGISTERED", "ar"),
        ("listener2@tahbeer.local", "TahbeerList2!2026", "خالد الشمري", "REGISTERED", "ar"),
    ]
    ids: dict[str, str] = {}
    for email, password, name, role, locale in wanted:
        existing = one(conn, "SELECT id FROM users WHERE email = ?", (email,))
        if existing:
            ids[role if role != "REGISTERED" else email] = existing["id"]
            continue
        uid = new_id(12)
        conn.execute(
            """INSERT INTO users(id, email, password_hash, name, role, locale, theme, email_verified_at, notify_inapp, notify_email, notify_sms, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (uid, email, hash_password(password), name, role, locale, "system", now, 1, 0 if email.endswith(".local") else 1, 0, now, now),
        )
        ids[role if role != "REGISTERED" else email] = uid
    return {
        "admin": ids.get("ADMIN", ""),
        "reviewer": ids.get("REVIEWER", ""),
        "listener": ids.get("listener@tahbeer.local", ""),
        "listener2": ids.get("listener2@tahbeer.local", ""),
    }


# ---------------------------------------------------------------------------
# Demo catalog
# ---------------------------------------------------------------------------
TRACK_SPECS = [
    {"id": "a1f4b001", "asset": "quran_alafasy_fatiha", "title": "سورة الفاتحة — تراويح الحرم المكي", "genre_id": "taraweeh", "performers": ["mishary"], "place_id": "makkah-haram", "maqamat": ["بيات"], "riwaya_id": "hafs", "quran_refs": [{"surah": 1, "ayahs": [1, 2, 3, 4, 5, 6, 7]}], "recording_year": 2024, "recording_month": 3, "recording_day": 15, "play_count": 1840, "art": "emerald", "tags": ["تراويح", "الحرم المكي", "رمضان"], "days_ago": 2},
    {"id": "a1f4b002", "asset": "quran_alafasy_ikhlas", "title": "سورة الإخلاص — تلاوة استوديو", "genre_id": "studio", "performers": ["mishary"], "place_id": "riyadh-studio", "maqamat": ["رست"], "riwaya_id": "hafs", "quran_refs": [{"surah": 112, "ayahs": [1, 2, 3, 4]}], "recording_year": 2023, "recording_precision": "year", "play_count": 920, "art": "teal", "tags": ["استوديو", "توحيد"], "days_ago": 8, "uploader": "listener2"},
    {"id": "a1f4b003", "asset": "quran_husary_falaq", "title": "سورة الفلق — تسجيل إذاعي", "genre_id": "studio", "performers": ["husary"], "place_id": "cairo-radio", "maqamat": ["صبا"], "riwaya_id": "hafs", "quran_refs": [{"surah": 113, "ayahs": [1, 2, 3, 4, 5]}], "recording_year": 1975, "recording_precision": "year", "play_count": 1320, "art": "sand", "tags": ["تسجيل تاريخي", "إذاعة"], "days_ago": 12},
    {"id": "a1f4b004", "asset": "quran_husary_kawthar", "title": "سورة الكوثر — تسجيل إذاعي", "genre_id": "studio", "performers": ["husary"], "place_id": "cairo-radio", "maqamat": ["عجم"], "riwaya_id": "hafs", "quran_refs": [{"surah": 108, "ayahs": [1, 2, 3]}], "recording_year": 1972, "recording_precision": "year", "play_count": 760, "art": "indigo", "tags": ["تسجيل تاريخي", "إذاعة"], "days_ago": 15},
    {"id": "a1f4b005", "asset": "quran_abdulbasit_fatiha", "title": "سورة الفاتحة — محافل القاهرة", "genre_id": "events", "performers": ["abdulbasit"], "place_id": "cairo-sayyida", "maqamat": ["بيات"], "riwaya_id": "hafs", "quran_refs": [{"surah": 1, "ayahs": [1, 2, 3, 4, 5, 6, 7]}], "recording_year": 1968, "recording_precision": "year", "play_count": 1590, "art": "amber", "tags": ["محافل", "تسجيل تاريخي"], "days_ago": 18},
    {"id": "a1f4b006", "asset": "quran_abdulbasit_duha", "title": "سورة الضحى — محافل القاهرة", "genre_id": "events", "performers": ["abdulbasit"], "place_id": "cairo-sayyida", "maqamat": ["صبا"], "riwaya_id": "hafs", "quran_refs": [{"surah": 93, "ayahs": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]}], "recording_year": 1971, "recording_precision": "year", "play_count": 1180, "art": "midnight", "tags": ["محافل", "تسجيل تاريخي"], "days_ago": 22, "uploader": "listener2"},
    {"id": "a1f4b007", "asset": "quran_maher_ikhlas", "title": "سورة الإخلاص — تراويح المسجد الحرام", "genre_id": "taraweeh", "performers": ["maher"], "place_id": "makkah-haram", "maqamat": ["بيات", "رست"], "riwaya_id": "hafs", "quran_refs": [{"surah": 112, "ayahs": [1, 2, 3, 4]}], "recording_year": 2025, "recording_month": 3, "recording_day": 20, "play_count": 1450, "art": "emerald", "tags": ["تراويح", "الحرم المكي"], "days_ago": 1},
    {"id": "a1f4b008", "asset": "quran_sudais_falaq", "title": "سورة الفلق — تهجد الحرم المكي", "genre_id": "tahajjud", "performers": ["sudais"], "place_id": "makkah-haram", "maqamat": ["صبا"], "riwaya_id": "hafs", "quran_refs": [{"surah": 113, "ayahs": [1, 2, 3, 4, 5]}], "recording_year": 2024, "recording_month": 4, "recording_day": 5, "play_count": 845, "art": "midnight", "tags": ["تهجد", "الحرم المكي"], "days_ago": 5},
    {"id": "a1f4b009", "asset": "adhan_maghrib", "title": "أذان المغرب — المسجد النبوي", "genre_id": "adhan", "performers": ["salem_muezzin"], "place_id": "madinah-masjid", "maqamat": ["حجاز"], "recording_year": 2024, "recording_month": 6, "recording_day": 1, "play_count": 1760, "art": "amber", "tags": ["أذان", "المسجد النبوي"], "days_ago": 3, "adhan_align": True},
    {"id": "a1f4b00a", "asset": "nasheed_talaa_al_badr", "title": "طلع البدر علينا", "genre_id": "nasheeds", "performers": ["abdulrahman_salim"], "place_id": "quba-mosque", "maqamat": ["بيات"], "lyricists": ["تراث الأنصار"], "recording_year": 2024, "recording_month": 9, "recording_day": 12, "play_count": 1340, "art": "rose", "tags": ["أنشودة", "استقبال النبي", "المدينة"], "days_ago": 4},
    {"id": "a1f4b00b", "asset": "nasheed_ya_tayba", "title": "يا طيبة", "genre_id": "nasheeds", "performers": ["abdulrahman_salim", "ansheed_team"], "place_id": "madinah-masjid", "maqamat": ["بيات", "حجاز"], "lyricists": ["تراث المدينة"], "recording_year": 2025, "recording_month": 1, "recording_day": 10, "play_count": 2050, "art": "emerald", "tags": ["أنشودة", "المدينة", "المسجد النبوي"], "days_ago": 6},
    {"id": "a1f4b00c", "asset": "nasheed_ya_rab_salli", "title": "يا رب صل على محمد", "genre_id": "nasheeds", "performers": ["ansheed_team"], "place_id": "jeddah-studio", "maqamat": ["رست"], "lyricists": ["تراث شعبي"], "recording_year": 2025, "recording_month": 2, "recording_day": 1, "play_count": 890, "art": "indigo", "tags": ["أنشودة", "صلاة على النبي"], "days_ago": 9},
    {"id": "a1f4b00d", "asset": "hidaa_ya_hadi_al_ees", "title": "يا حادي العيس", "genre_id": "hidaa", "performers": ["salem_harbi"], "place_id": "ala-wadi", "maqamat": ["حجاز"], "lyricists": ["تراث بدوي"], "recording_year": 2024, "recording_month": 11, "recording_day": 20, "play_count": 410, "art": "sand", "tags": ["حداء", "تراث", "العلا"], "days_ago": 11},
    {"id": "a1f4b00e", "asset": "duaa_qunut", "title": "دعاء القنوت", "genre_id": "duaa", "performers": ["abdullah_salem"], "place_id": "riyadh-jamia", "maqamat": ["بيات"], "recording_year": 2025, "recording_month": 3, "recording_day": 1, "play_count": 640, "art": "teal", "tags": ["دعاء", "قنوت", "تراويح"], "days_ago": 7},
    {"id": "a1f4b00f", "asset": "duaa_safar", "title": "دعاء السفر", "genre_id": "duaa", "performers": ["abdullah_salem"], "place_id": "dubai-studio", "recording_year": 2025, "recording_month": 6, "recording_day": 15, "play_count": 510, "art": "midnight", "tags": ["دعاء", "سفر"], "days_ago": 10, "uploader": "listener2"},
    {"id": "a1f4b010", "asset": "hadith_innama", "title": "حديث إنما الأعمال بالنيات", "genre_id": "hadith", "performers": ["salih_omari"], "place_id": "riyadh-dar", "hadith_book": "كتاب الإيمان", "hadith_refs": [{"chapter": "باب الأعمال بالنية", "numbers": [1]}, {"chapter": "باب النصيحة", "numbers": [2]}], "recording_year": 2025, "recording_month": 4, "recording_day": 5, "play_count": 720, "art": "indigo", "tags": ["حديث", "الأربعون النووية", "النية"], "days_ago": 3},
    {"id": "a1f4b011", "asset": "hadith_adab", "title": "أحاديث في حفظ اللسان والجار", "genre_id": "hadith", "performers": ["salih_omari"], "place_id": "madinah-masjid", "hadith_book": "كتاب الآداب", "hadith_refs": [{"chapter": "باب حفظ اللسان", "numbers": [3]}, {"chapter": "باب لا ضرر ولا ضرار", "numbers": [4]}], "recording_year": 2024, "recording_month": 8, "recording_day": 20, "play_count": 560, "art": "rose", "tags": ["حديث", "الأربعون النووية", "الآداب"], "days_ago": 6},
    {"id": "a1f4b012", "asset": "hadith_lisan", "title": "حديث من كان يؤمن بالله واليوم الآخر", "genre_id": "hadith", "performers": ["salih_omari"], "place_id": "riyadh-dar", "hadith_book": "كتاب الآداب", "hadith_refs": [{"chapter": "باب حفظ اللسان", "numbers": [3]}], "recording_year": 2025, "recording_month": 5, "recording_day": 9, "play_count": 430, "art": "slate", "tags": ["حديث", "حفظ اللسان"], "days_ago": 13},
]


def _write_seed_lyrics(conn, track_id: str, asset_key: str, asset: dict, admin_id: str, asset_path: Path) -> None:
    now = now_iso()
    segments: list[dict] = []
    source = "seed_curated"
    if asset_key == "adhan_maghrib":
        try:
            dur = float(asset["duration"])
            intervals = voiced_intervals(asset_path, dur)
            phrases = build_adhan_phrases("أذان المغرب")
            aligned = align_units_with_breaths([{"text": p} for p in phrases], int(dur * 1000), intervals, "", [])
            segments = [{"start_ms": a["start_ms"], "end_ms": a["end_ms"], "text": p, "confidence": a["confidence"], "source": "adhan_phrases"} for p, a in zip(phrases, aligned)]
            source = "adhan_breath_alignment"
        except Exception as exc:
            log.warning("seed adhan alignment failed: %s", exc)
            return
    else:
        for s in asset.get("segments") or []:
            text = str(s.get("text") or "").lstrip("\ufeff").strip()
            if not text:
                continue
            seg = {
                "start_ms": int(s["start_ms"]), "end_ms": int(s["end_ms"]), "text": text,
                "confidence": s.get("confidence", 0.95),
                "source": "quran_ayah_timing" if s.get("surah") else ("hadith_text_alignment" if s.get("hadith_number") else "planned_lines"),
            }
            for k in ("surah", "ayah", "chapter", "hadith_number"):
                if s.get(k) is not None:
                    seg[k] = s[k]
            segments.append(seg)
    if not segments:
        return
    conn.execute(
        "INSERT OR REPLACE INTO lyrics(track_id, status, source, generated_at, approved_at, approved_by, updated_at) VALUES (?,?,?,?,?,?,?)",
        (track_id, "APPROVED", source, now, now, admin_id, now),
    )
    for idx, s in enumerate(segments):
        conn.execute(
            """INSERT INTO lyric_segments(track_id, idx, start_ms, end_ms, text, surah, ayah, chapter, hadith_number, confidence, source, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                track_id, idx, int(s["start_ms"]), int(s["end_ms"]), s["text"], s.get("surah"), s.get("ayah"),
                s.get("chapter"), s.get("hadith_number"), float(s.get("confidence") or 0.9), s.get("source") or "seed_curated", now, now,
            ),
        )


def seed_demo(conn, users: dict[str, str]) -> None:
    """Create the demo catalog rows + approved lyrics + processing jobs. Heavy
    media work happens asynchronously in the background worker."""
    if get_setting("seed_demo_done", False, conn):
        return
    if not settings.seed_demo:
        return
    manifest_path = settings.seed_assets_dir / "manifest.json"
    if not manifest_path.exists():
        log.warning("seed manifest missing at %s; skipping demo catalog", manifest_path)
        return
    if scalar(conn, "SELECT COUNT(*) FROM tracks", default=0) > 0:
        set_setting("seed_demo_done", True, conn)
        return
    manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    assets = manifest.get("assets") or {}
    now = now_utc()
    uploader_id = users.get("listener") or users.get("admin")
    reviewer_id = users.get("reviewer") or users.get("admin")
    admin_id = users.get("admin") or reviewer_id
    created: dict[str, dict] = {}

    for index, spec in enumerate(TRACK_SPECS):
        asset = assets.get(spec["asset"])
        if not asset:
            log.warning("seed asset missing: %s", spec["asset"])
            continue
        asset_path = settings.seed_assets_dir / asset["file"]
        if not asset_path.exists():
            log.warning("seed audio missing: %s", asset_path)
            continue
        track_id = spec["id"]
        upload_id = f"seed-up-{track_id}"
        payload = {
            "title": spec["title"], "genre_id": spec["genre_id"], "performer_ids": spec.get("performers", []),
            "place_id": spec.get("place_id"), "maqamat": spec.get("maqamat", []), "lyricists": spec.get("lyricists", []),
            "recording_year": spec.get("recording_year"), "recording_month": spec.get("recording_month"), "recording_day": spec.get("recording_day"),
            "recording_precision": spec.get("recording_precision"),
        }
        if spec.get("riwaya_id"):
            payload["riwaya_id"] = spec["riwaya_id"]
        if spec.get("quran_refs"):
            payload["quran_refs"] = spec["quran_refs"]
        if spec.get("hadith_book"):
            payload["hadith_book"] = spec["hadith_book"]
            payload["hadith_refs"] = spec["hadith_refs"]
        payload["custom_tags"] = spec.get("tags", [])
        resolved = resolve_track_payload(conn, payload, None)

        # Artwork: tracks without custom artwork receive generated default artwork
        # (with minimal track info) during processing.
        artwork_rel = None
        artwork_mime = None
        artwork_sha = None

        # Quarantine copy.
        q_dir = settings.storage_dir / "quarantine" / upload_id
        q_dir.mkdir(parents=True, exist_ok=True)
        q_file = q_dir / "original.mp3"
        shutil.copyfile(asset_path, q_file)
        q_rel = str(q_file.relative_to(settings.data_dir)).replace("\\", "/")

        uid = uploader_id if spec.get("uploader") != "listener2" else (users.get("listener2") or uploader_id)
        conn.execute(
            """INSERT INTO upload_requests(id, user_id, title, genre_id, performer_ids_json, place_id, recording_year, recording_month, recording_day,
                   recording_precision, lyricists_json, hadith_book, original_filename, file_path, file_size, real_format, status, analysis_status,
                   reviewed_by, reviewed_at, track_id, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                upload_id, uid, spec["title"], spec["genre_id"], j(spec.get("performers", [])), spec.get("place_id"),
                spec.get("recording_year"), spec.get("recording_month"), spec.get("recording_day"), spec.get("recording_precision") or "",
                j(spec.get("lyricists", [])), spec.get("hadith_book"), asset_path.name, q_rel, q_file.stat().st_size, "mp3",
                "APPROVED", "READY", reviewer_id, now_iso(), track_id, iso(now - timedelta(days=spec.get("days_ago", 1) + 2)), iso(now - timedelta(days=spec.get("days_ago", 1) + 1)),
            ),
        )
        create_track_row(
            conn, resolved, track_id=track_id, status="PROCESSING", version=1,
            artwork_path=artwork_rel, artwork_mime=artwork_mime, artwork_sha256=artwork_sha,
            created_by=admin_id, upload_id=upload_id,
        )
        created_at = iso(now - timedelta(days=spec.get("days_ago", 1), hours=index))
        conn.execute(
            "UPDATE tracks SET created_at = ?, updated_at = ?, published_at = ?, play_count = ?, upload_id = ? WHERE id = ?",
            (created_at, created_at, created_at, int(spec.get("play_count") or 0), upload_id, track_id),
        )
        _write_seed_lyrics(conn, track_id, spec["asset"], asset, admin_id, asset_path)
        enqueue_job(conn, "process_track", {"track_id": track_id}, max_attempts=1)
        created[track_id] = {"spec": spec, "asset": asset, "duration": float(asset.get("duration") or 30.0)}

    if not created:
        return
    _seed_sections(conn, created)
    _seed_library_and_listening(conn, users, created)
    set_setting("seed_demo_done", True, conn)
    set_setting("default_artwork_v1_done", True, conn)
    set_setting("default_artwork_v2_done", True, conn)
    set_setting("analysis_v2_done", True, conn)
    set_setting("auto_lyrics_v2_done", True, conn)
    audit("seed.demo_catalog", {"id": admin_id, "email": settings.default_admin_email, "role": "ADMIN"}, "catalog", None, f"Seeded demo catalog with {len(created)} tracks and queued processing jobs", conn=conn)
    log.info("seeded demo catalog metadata for %d tracks (processing queued)", len(created))


def _seed_sections(conn, created: dict[str, dict]) -> None:
    now = now_iso()
    editor_items = [
        ("a1f4b001", "افتتاحية خاشعة من تراويح الحرم المكي", "A serene Taraweeh opening from the Grand Mosque"),
        ("a1f4b00b", "أنشودة المدينة الأشهر بصوت دافئ", "The beloved Madinah nasheed in a warm performance"),
        ("a1f4b005", "تلاوة محافل خالدة للشيخ عبد الباسط", "An enduring event recitation by Abdul Basit"),
        ("a1f4b009", "أذان المغرب من المسجد النبوي", "Maghrib adhan from the Prophet's Mosque"),
        ("a1f4b010", "حديث النية بصوت واضح ومؤثر", "The hadith of intention, clearly and movingly recited"),
        ("a1f4b00a", "طلع البدر علينا كما يرددها أهل المدينة", "Tala'a al-Badr as sung by the people of Madinah"),
    ]
    conn.execute(
        "INSERT INTO curated_sections(id, name_ar, name_en, description_ar, description_en, kind, is_active, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        ("editors-picks", "اختيارات المحررين", "Editors' Picks", "مختارات أسبوعية بعناية فريق التحرير من تلاوات وأناشيد وأحاديث وأدعية.", "A weekly hand-picked selection of recitations, nasheeds, hadith and supplications reviewed by our editors.", "editors_picks", 1, 0, now, now),
    )
    for pos, (tid, nar, nen) in enumerate(editor_items):
        if tid in created:
            conn.execute("INSERT OR IGNORE INTO curated_section_items(section_id, track_id, position, note_ar, note_en) VALUES (?,?,?,?,?)", ("editors-picks", tid, pos, nar, nen))

    h = _today_hijri()
    month_ar, month_en = HIJRI_MONTHS[h.month - 1]
    start, end = _hijri_month_window(h.year, h.month)
    sid = f"hijri-{h.year}-{h.month:02d}"
    conn.execute(
        "INSERT OR IGNORE INTO curated_sections(id, name_ar, name_en, description_ar, description_en, kind, starts_at, ends_at, is_active, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (sid, f"نفحات {month_ar}", f"{month_en} Reflections", f"مختارات تناسب أيام {month_ar} من عام {h.year} هـ: تلاوات وأناشيد وأدعية للاستماع والتأمل.", f"Recordings chosen for the days of {month_en} {h.year} AH: recitations, nasheeds and supplications for reflection.", "hijri_seasonal", iso(start), iso(end), 1, 1, now, now),
    )
    seasonal_items = ["a1f4b007", "a1f4b002", "a1f4b010", "a1f4b00c", "a1f4b006"]
    for pos, tid in enumerate(seasonal_items):
        if tid in created:
            conn.execute("INSERT OR IGNORE INTO curated_section_items(section_id, track_id, position, note_ar, note_en) VALUES (?,?,?,?,?)", (sid, tid, pos, "مختار لهذا الشهر الهجري", f"Selected for {month_en}"))

    # An inactive future-oriented sample collection with an activation window.
    conn.execute(
        "INSERT OR IGNORE INTO curated_sections(id, name_ar, name_en, description_ar, description_en, kind, starts_at, ends_at, is_active, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        ("collection-night-recitations", "تلاوات الليل", "Night Recitations", "تلاوات هادئة تناسب قيام الليل والخلوات.", "Quiet recitations suited to night prayer and solitude.", "collection", None, None, 1, 2, now, now),
    )
    for pos, tid in enumerate(["a1f4b008", "a1f4b004", "a1f4b003", "a1f4b00f", "a1f4b00d"]):
        if tid in created:
            conn.execute("INSERT OR IGNORE INTO curated_section_items(section_id, track_id, position, note_ar, note_en) VALUES (?,?,?,?,?)", ("collection-night-recitations", tid, pos, None, None))


def _seed_library_and_listening(conn, users: dict[str, str], created: dict[str, dict]) -> None:
    u1, u2 = users.get("listener"), users.get("listener2")
    now = now_iso()
    if not u1 or not u2:
        return
    ratings = [
        (u1, "a1f4b001", 5), (u1, "a1f4b00b", 5), (u1, "a1f4b00a", 4), (u1, "a1f4b009", 4), (u1, "a1f4b00e", 5),
        (u1, "a1f4b010", 4), (u1, "a1f4b003", 4), (u1, "a1f4b006", 5), (u2, "a1f4b005", 5), (u2, "a1f4b008", 4), (u2, "a1f4b00c", 4),
    ]
    for uid, tid, rating in ratings:
        if tid in created:
            conn.execute("INSERT OR IGNORE INTO ratings(user_id, track_id, rating, created_at, updated_at) VALUES (?,?,?,?,?)", (uid, tid, rating, now, now))
    comments = [
        (u1, "a1f4b001", "تلاوة خاشعة، وكأنك واقف في صحن الحرم المكي."),
        (u1, "a1f4b00b", "أنشودة محببة إلى القلب، أسمعها كل صباح."),
        (u1, "a1f4b00e", "من أجمل الأدعية، أستمع إليها بعد التراويح."),
        (u2, "a1f4b005", "صوت الشيخ عبد الباسط يملأ المكان هيبة."),
    ]
    for uid, tid, body in comments:
        if tid in created:
            conn.execute("INSERT OR IGNORE INTO comments(user_id, track_id, body, created_at, updated_at) VALUES (?,?,?,?,?)", (uid, tid, body, now, now))
    favs_u1 = ["a1f4b001", "a1f4b00b", "a1f4b009", "a1f4b00e", "a1f4b010", "a1f4b003", "a1f4b006"]
    for i, tid in enumerate(favs_u1):
        if tid in created:
            conn.execute("INSERT OR IGNORE INTO favorites(user_id, track_id, created_at) VALUES (?,?,?)", (u1, tid, iso(now_utc() - timedelta(days=i + 1))))
    for tid in ("a1f4b005", "a1f4b00c", "a1f4b00f"):
        if tid in created:
            conn.execute("INSERT OR IGNORE INTO favorites(user_id, track_id, created_at) VALUES (?,?,?)", (u2, tid, now))
    playlists = [
        ("pl-seed01", u1, "تأملات الفجر", "تلاوات وأناشيد هادئة لبداية اليوم.", 0, ["a1f4b001", "a1f4b003", "a1f4b007", "a1f4b00a"]),
        ("pl-seed02", u1, "أناشيد وحداء", "أناشيد المدينة وحداء البادية.", 1, ["a1f4b00a", "a1f4b00b", "a1f4b00d", "a1f4b00c"]),
        ("pl-seed03", u2, "المحافل والتراويح", "تلاوات المحافل والتراويح.", 0, ["a1f4b005", "a1f4b006", "a1f4b007"]),
    ]
    for pid, uid, name, desc, pos, items in playlists:
        conn.execute("INSERT OR IGNORE INTO playlists(id, user_id, name, description, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", (pid, uid, name, desc, pos, now, now))
        for ipos, tid in enumerate(items):
            if tid in created:
                conn.execute("INSERT OR IGNORE INTO playlist_items(playlist_id, track_id, position, added_at) VALUES (?,?,?,?)", (pid, tid, ipos, now))

    # Synthetic listening history (real listening replaces/augments this via telemetry).
    # Profiles are intentionally distinct so co-listening + content sources have signal.
    profiles = {
        u1: {"a1f4b001": (4, 42), "a1f4b00b": (5, 100), "a1f4b00a": (3, 75), "a1f4b009": (3, 70), "a1f4b00e": (4, 82), "a1f4b010": (2, 55), "a1f4b003": (2, 66)},
        u2: {"a1f4b005": (5, 96), "a1f4b008": (4, 64), "a1f4b00c": (3, 70), "a1f4b004": (2, 50), "a1f4b006": (3, 80), "a1f4b00f": (2, 60)},
    }
    anon_profiles = {
        "seed-anon-a": {"a1f4b005": (4, 90), "a1f4b001": (3, 60), "a1f4b009": (2, 55), "a1f4b00c": (2, 50)},
        "seed-anon-b": {"a1f4b007": (4, 88), "a1f4b002": (2, 44), "a1f4b010": (3, 72), "a1f4b00f": (2, 52), "a1f4b00d": (1, 30)},
        "seed-anon-c": {"a1f4b00b": (4, 92), "a1f4b00a": (2, 48), "a1f4b006": (3, 78), "a1f4b003": (2, 52)},
    }
    for uid, prof in profiles.items():
        for tid, (days_ago, completion) in prof.items():
            if tid not in created:
                continue
            dur = created[tid]["duration"]
            ts = iso(now_utc() - timedelta(days=days_ago, hours=(hash(tid) % 7)))
            sid = f"seed-s-{uid[:6]}-{tid}"
            delta = round(min(dur, 40.0), 2)
            conn.execute(
                "INSERT OR IGNORE INTO listen_sessions(id, track_id, user_id, visitor_pseudo, counted_play, total_seconds, last_position, completed, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (sid, tid, uid, None, 1, delta, delta, 1 if completion >= 90 else 0, ts, ts),
            )
            conn.execute(
                "INSERT INTO listening_events(session_id, track_id, user_id, visitor_pseudo, delta_seconds, position, duration, completion, counted_play, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (sid, tid, uid, None, delta, delta, dur, completion, 1, ts),
            )
    for vp, prof in anon_profiles.items():
        for tid, (days_ago, completion) in prof.items():
            if tid not in created:
                continue
            dur = created[tid]["duration"]
            ts = iso(now_utc() - timedelta(days=days_ago, hours=(hash(vp + tid) % 9)))
            sid = f"seed-s-{vp}-{tid}"
            delta = round(min(dur, 36.0), 2)
            conn.execute(
                "INSERT OR IGNORE INTO listen_sessions(id, track_id, user_id, visitor_pseudo, counted_play, total_seconds, last_position, completed, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (sid, tid, None, vp, 1, delta, delta, 1 if completion >= 90 else 0, ts, ts),
            )
            conn.execute(
                "INSERT INTO listening_events(session_id, track_id, user_id, visitor_pseudo, delta_seconds, position, duration, completion, counted_play, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (sid, tid, None, vp, delta, delta, dur, completion, 1, ts),
            )


def apply_content_updates(conn) -> int:
    """Idempotent text migrations for existing deployments: refreshed Arabic brand
    name, seasonal section wording and the expanded riwayat list."""
    changed = 0
    brand_tables = [
        ("system_settings", "value", "key = 'site_name_ar' AND value LIKE '%تهبير%'"),
        ("performers", "name_ar", "name_ar LIKE '%تهبير%'"),
        ("performers", "bio_ar", "bio_ar LIKE '%تهبير%'"),
        ("places", "name_ar", "name_ar LIKE '%تهبير%'"),
        ("curated_sections", "name_ar", "name_ar LIKE '%تهبير%'"),
        ("curated_sections", "description_ar", "description_ar LIKE '%تهبير%'"),
        ("curated_section_items", "note_ar", "note_ar LIKE '%تهبير%'"),
        ("users", "name", "name LIKE '%تهبير%'"),
    ]
    for table, col, where in brand_tables:
        cur = conn.execute(f"UPDATE {table} SET {col} = REPLACE({col}, 'تهبير', 'تحبير') WHERE {where}")
        changed += max(0, cur.rowcount)
    cur = conn.execute(
        "UPDATE curated_sections SET name_ar = REPLACE(name_ar, 'مجالس ', 'نفحات '), "
        "name_en = REPLACE(name_en, ' Gatherings', ' Reflections') "
        "WHERE kind = 'hijri_seasonal' AND name_ar LIKE 'مجالس %'"
    )
    changed += max(0, cur.rowcount)
    # Clean legacy wording stored in version/audit summaries on existing deployments.
    for table in ("track_versions", "audit_log"):
        cur = conn.execute(
            f"UPDATE {table} SET summary = REPLACE(REPLACE(REPLACE(summary, "
            "'canonical metadata', 'metadata'), 'Canonical metadata', 'Metadata'), 'canonical', 'standard') "
            "WHERE summary LIKE '%canonical%' OR summary LIKE '%Canonical%'"
        )
        changed += max(0, cur.rowcount)
    return changed


def seed_all() -> None:
    with db(write=True) as conn:
        seed_settings(conn)
        seed_taxonomy(conn)
        seed_quran(conn)
        seed_hadith(conn)
        seed_places_and_people(conn)
        users = seed_users(conn)
        changed = apply_content_updates(conn)
        if changed:
            enqueue_job(conn, "rebuild_search", {}, max_attempts=1, dedupe=True)
    # Demo catalog gets its own transaction; job rows are committed before worker start.
    with db(write=True) as conn:
        seed_demo(conn, users)
    # Existing deployments from before the info-rich default artwork update:
    # regenerate demo artwork (and any missing artwork) once in the background.
    with db(write=True) as conn:
        if not get_setting("default_artwork_v1_done", False, conn):
            if scalar(conn, "SELECT COUNT(*) FROM tracks", default=0) > 0:
                enqueue_job(conn, "refresh_default_artwork", {"trigger": "content_update"}, max_attempts=1, dedupe=True)
            set_setting("default_artwork_v1_done", True, conn)
        if not get_setting("default_artwork_v2_done", False, conn):
            if scalar(conn, "SELECT COUNT(*) FROM tracks", default=0) > 0:
                enqueue_job(conn, "refresh_default_artwork", {"trigger": "content_update"}, max_attempts=1, dedupe=True)
            set_setting("default_artwork_v2_done", True, conn)
        if not get_setting("default_artwork_v3_done", False, conn):
            if scalar(conn, "SELECT COUNT(*) FROM tracks", default=0) > 0:
                enqueue_job(conn, "refresh_default_artwork", {"trigger": "artwork_v3_logo_harakat"}, max_attempts=1, dedupe=True)
            set_setting("default_artwork_v3_done", True, conn)
        if not get_setting("analysis_v2_done", False, conn):
            if scalar(conn, "SELECT COUNT(*) FROM upload_requests WHERE analysis_json IS NOT NULL", default=0) > 0:
                enqueue_job(conn, "refresh_upload_analysis", {"trigger": "v2"}, max_attempts=1, dedupe=True)
            set_setting("analysis_v2_done", True, conn)
        if not get_setting("auto_lyrics_v2_done", False, conn):
            if scalar(conn, "SELECT COUNT(*) FROM lyrics WHERE status = 'DRAFT'", default=0) > 0:
                enqueue_job(conn, "refresh_auto_lyrics", {"trigger": "v2"}, max_attempts=1, dedupe=True)
            set_setting("auto_lyrics_v2_done", True, conn)
    log.info("seeding complete")
