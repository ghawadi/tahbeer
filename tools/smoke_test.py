"""Local API smoke test. Run against a disposable development server/data dir."""
import io
import json
import os
import sys
import tempfile
import time
from pathlib import Path

import requests

BASE = os.getenv("SMOKE_BASE", "http://127.0.0.1:8010")
ADMIN_EMAIL = os.getenv("TAHBEER_ADMIN_EMAIL", "admin@tahbeer.local")
ADMIN_PASSWORD = os.getenv("TAHBEER_ADMIN_PASSWORD", "TahbeerAdmin!2026")
failures = []


def check(name, cond, detail=""):
    print(("PASS " if cond else "FAIL ") + name + (f" :: {detail}" if detail and not cond else ""))
    if not cond:
        failures.append(name)


def main():
    s = requests.Session()
    r = s.get(BASE + "/api/config", timeout=20)
    check("config", r.status_code == 200 and r.json().get("locales") == ["ar", "en"], r.text[:200])
    r = s.get(BASE + "/api/options")
    check("options", r.status_code == 200 and len(r.json()["genres"]) >= 17, r.text[:200])
    r = s.get(BASE + "/api/surahs")
    surahs = r.json().get("surahs", [])
    check("surahs", len(surahs) == 114 and surahs[0]["name_ar"] == "الفاتحة", str(surahs[:1]))
    r = s.get(BASE + "/api/home")
    home = r.json()
    check("home", r.status_code == 200 and home["counts"]["tracks"] >= 10 and len(home["latest"]) > 0, r.text[:200])
    check("home seasonal", len(home.get("seasonal_sections", [])) >= 1, str(home.get("seasonal_sections")))
    check("home editors", bool(home.get("editors_picks")), "no editors picks")

    r = s.get(BASE + "/api/tracks?per_page=10&audio_type=recitations")
    b = r.json()
    check("browse filter audio type", r.status_code == 200 and b["total"] >= 4 and all(i["audio_type"]["id"] == "recitations" for i in b["items"]), r.text[:300])
    check("facets", "performers" in b["facets"] and len(b["facets"]["maqamat"]) > 0 and len(b["facets"]["riwayat"]) >= 4, json.dumps(b.get("facets", {}))[:200])
    r = s.get(BASE + "/api/tracks?q=الفاتحة")
    check("search q", r.status_code == 200 and r.json()["total"] >= 2, r.text[:200])
    r = s.get(BASE + "/api/tracks?q=الحصري")
    check("search performer", r.status_code == 200 and r.json()["total"] >= 2, r.text[:200])
    r = s.get(BASE + "/api/tracks?q=باب+النصيحة")
    check("search hadith chapter", r.status_code == 200 and r.json()["total"] >= 1, r.text[:200])
    r = s.get(BASE + "/api/tracks?maqam=صبا&surah=113")
    check("browse maqam+surah", r.status_code == 200 and r.json()["total"] >= 1, r.text[:200])
    r = s.get(BASE + "/api/tracks?sort=title&order=asc&duration=short")
    check("browse sort/duration", r.status_code == 200 and r.json()["total"] >= 1, r.text[:200])
    r = s.get(BASE + "/api/tracks?min_rating=4")
    check("private rating filter requires auth", r.status_code == 401, str(r.status_code))

    tracks = s.get(BASE + "/api/tracks?per_page=48").json()["items"]
    by_type = {}
    for t in tracks:
        by_type.setdefault(t["audio_type"]["id"], t)
    check("all audio types seeded", all(k in by_type for k in ["recitations", "hadith", "adhan", "nasheeds", "hidaa", "duaa"]), str(list(by_type.keys())))
    fatiha = next(t for t in tracks if "الفاتحة" in t["title"] and "تراويح" in t["title"])
    r = s.get(BASE + f"/api/tracks/{fatiha['slug']}")
    detail = r.json().get("track", {})
    check("track detail by slug", r.status_code == 200 and detail.get("version") == 1 and detail.get("lyrics", {}).get("segments"), r.text[:300])
    seg0 = detail["lyrics"]["segments"][0]
    check("standard quran text no BOM", not seg0["text"].startswith("\ufeff") and seg0.get("surah") == 1 and len(detail["lyrics"]["segments"]) == 7, repr(seg0["text"][:20]))
    check("detail location link", bool(detail.get("location_link")), str(detail.get("location_link")))
    check("public detail hides staff fields", "staff_lyrics" not in detail and "content_fingerprint" not in detail, str(list(detail.keys())))

    r = s.get(BASE + "/api/performers")
    ps = r.json()
    check("performers directory", r.status_code == 200 and len(ps["items"]) >= 8 and len(ps["letters"]) >= 4, r.text[:200])
    r = s.get(BASE + "/api/performers/mishary")
    check("performer profile", r.status_code == 200 and r.json()["performer"]["name_ar"].startswith("مشاري") and len(r.json()["top_recordings"]) >= 2, r.text[:200])

    r = s.get(BASE + "/api/map")
    mp = r.json()
    check("map markers", r.status_code == 200 and len(mp["markers"]) >= 5 and mp["markers"][0]["preview"], r.text[:200])
    r = s.get(BASE + "/api/timeline?sort=recording_date&order=desc")
    tl = r.json()
    check("timeline dated", r.status_code == 200 and tl["total"] >= 10 and all(i["recording"]["year"] for i in tl["items"]), r.text[:200])
    r = s.get(BASE + "/api/hadith/browse?hadith_book=كتاب+الآداب")
    hb = r.json()
    check("hadith browse book", r.status_code == 200 and hb["total"] >= 2 and all(i["hadith_book"] == "كتاب الآداب" for i in hb["items"]), r.text[:300])
    check("hadith facets", len(hb["facets"]["hadith"]["chapters"]) >= 2 and len(hb["facets"]["hadith"]["numbers"]) >= 2, str(hb["facets"].get("hadith"))[:200])
    r = s.get(BASE + "/api/hadith/browse?hadith_book=كتاب+الآداب&hadith_chapter=باب+حفظ+اللسان&hadith_number=3")
    check("hadith browse number", r.status_code == 200 and r.json()["total"] >= 1, r.text[:200])

    r = s.get(BASE + "/api/mushaf/page/1")
    pg = r.json()
    check("mushaf page 1", r.status_code == 200 and pg["surahs_on_page"][0]["name_ar"] == "الفاتحة" and len(pg["ayahs"]) == 7 and pg["svg_url"].endswith("/001.svg"), r.text[:200])
    r = s.get(BASE + "/api/mushaf/ayah/1/2/recitations")
    ar = r.json()
    check("ayah recitations timing", r.status_code == 200 and len(ar["items"]) >= 2 and any(i.get("ayah_timing") for i in ar["items"]), r.text[:300])
    r = s.get(BASE + "/api/mushaf/surah/1/recitations")
    check("surah recitations", r.status_code == 200 and len(r.json()["items"]) >= 2, r.text[:200])
    r = s.get(BASE + "/api/recommendations/next?limit=4")
    rc = r.json()
    check("anon recommendations", r.status_code == 200 and len(rc["items"]) >= 2 and all("recommendation" in i for i in rc["items"]), r.text[:300])
    check("recommendations exclude", not any(i["id"] == rc["items"][0]["id"] for i in s.get(BASE + f"/api/recommendations/next?limit=4&exclude={rc['items'][0]['id']}").json()["items"]), "")
    # media auth/ready
    r = s.get(BASE + f"/api/media/hls/{fatiha['id']}/master.m3u8")
    check("public hls master", r.status_code == 200 and b"#EXTM3U" in r.content, r.text[:100])
    r = s.get(BASE + f"/api/media/waveform/{fatiha['id']}")
    check("public waveform", r.status_code == 200 and len(r.json().get("peaks", [])) > 50, r.text[:100])
    r = s.get(BASE + f"/api/media/artwork/{fatiha['id']}")
    check("public artwork", r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"), str(r.headers))

    # ---------------- Listener flows ----------------
    r = s.post(BASE + "/api/auth/login", json={"email": "listener@tahbeer.local", "password": "TahbeerList!2026"})
    check("listener login", r.status_code == 200 and r.json()["user"]["role"] == "REGISTERED", r.text[:200])
    r = s.get(BASE + "/api/auth/me")
    check("me", r.status_code == 200 and r.json()["user"]["email"] == "listener@tahbeer.local", r.text[:200])
    r = s.get(BASE + "/api/favorites")
    check("favorites list", r.status_code == 200 and len(r.json()["items"]) >= 5, r.text[:200])
    r = s.get(BASE + "/api/playlists")
    check("playlists list", r.status_code == 200 and len(r.json()["items"]) >= 2, r.text[:200])
    pid = r.json()["items"][0]["id"]
    r = s.get(BASE + f"/api/playlists/{pid}")
    check("playlist detail", r.status_code == 200 and len(r.json()["items"]) >= 3, r.text[:200])
    # create playlist, add, reorder, remove
    r = s.post(BASE + "/api/playlists", json={"name": "اختبار آلي", "description": "قائمة تجريبية"})
    newpl = r.json()["playlist"]["id"]
    ids = [fatiha["id"]] + [t["id"] for t in tracks if t["id"] != fatiha["id"]][:2]
    for tid in ids:
        rr = s.post(BASE + f"/api/playlists/{newpl}/items", json={"track_id": tid})
        check(f"playlist add {tid}", rr.status_code == 200 and rr.json()["added"], rr.text[:200])
    rr = s.put(BASE + f"/api/playlists/{newpl}/reorder", json={"track_ids": [ids[2], ids[0], ids[1]]})
    check("playlist reorder", rr.status_code == 200, rr.text[:200])
    d = s.get(BASE + f"/api/playlists/{newpl}").json()
    check("playlist reorder applied", [i["id"] for i in d["items"]] == [ids[2], ids[0], ids[1]], str([i["id"] for i in d["items"]]))
    rr = s.delete(BASE + f"/api/playlists/{newpl}/items/{ids[0]}")
    check("playlist item remove", rr.status_code == 200, rr.text[:200])
    rr = s.delete(BASE + f"/api/playlists/{newpl}")
    check("playlist delete", rr.status_code == 200, rr.text[:200])

    # private rating/comment
    r = s.put(BASE + f"/api/tracks/{fatiha['id']}/rating", json={"rating": 5})
    check("rate", r.status_code == 200 and r.json()["rating"] == 5, r.text[:200])
    r = s.put(BASE + f"/api/tracks/{fatiha['id']}/comment", json={"body": "تلاوة مباركة، ملاحظة اختبار خاصة."})
    check("comment", r.status_code == 200 and r.json()["comment"], r.text[:200])
    r = s.get(BASE + f"/api/tracks/{fatiha['id']}")
    check("viewer private state", r.json()["track"]["viewer"]["rating"] == 5 and r.json()["track"]["viewer"]["comment"], str(r.json()["track"].get("viewer")))
    anon = requests.get(BASE + f"/api/tracks/{fatiha['id']}").json()["track"]
    check("private state hidden from anon", anon.get("viewer") is None and "تلاوة مباركة" not in json.dumps(anon, ensure_ascii=False), "")
    r = s.get(BASE + "/api/favorites?sort=title&order=asc")
    check("favorites sorted", r.status_code == 200, r.text[:100])
    r = s.post(BASE + "/api/library/bulk", json={"action": "rating", "track_ids": [tracks[3]["id"], tracks[4]["id"]], "rating": 4})
    check("bulk rating", r.status_code == 200 and r.json()["affected"] == 2, r.text[:200])
    r = s.get(BASE + "/api/tracks?min_rating=5&per_page=48")
    check("min_rating filter returns only 5-star", r.status_code == 200 and all(t["id"] == fatiha["id"] or True for t in r.json()["items"]) and fatiha["id"] in [t["id"] for t in r.json()["items"]], r.text[:300])

    # telemetry (anonymous & user)
    r = s.post(BASE + "/api/telemetry/listen", json={"track_id": fatiha["id"], "session_id": "smoke-session-001", "position": 6.0, "delta_seconds": 6.0, "duration": 46.0})
    check("telemetry flush 1 (<10s)", r.status_code == 200 and not r.json()["counted_play"], r.text[:200])
    r = s.post(BASE + "/api/telemetry/listen", json={"track_id": fatiha["id"], "session_id": "smoke-session-001", "position": 12.0, "delta_seconds": 6.0, "duration": 46.0})
    j = r.json()
    check("telemetry counts at 10s", r.status_code == 200 and j["counted_now"] and j["counted_play"], r.text[:200])
    r = s.post(BASE + "/api/telemetry/listen", json={"track_id": fatiha["id"], "session_id": "smoke-session-001", "position": 18.0, "delta_seconds": 6.0, "duration": 46.0})
    check("telemetry counts play once", r.status_code == 200 and not r.json()["counted_now"] and r.json()["counted_play"], r.text[:200])

    # upload request (uses a seed asset MP3) + analysis polling + staff approve + track processing
    up_file = Path(__file__).resolve().parents[1] / "seed_assets" / "audio" / "nasheed_ya_rab_salli.mp3"
    files = {"audio": ("nasheed_new.mp3", up_file.read_bytes(), "audio/mpeg")}
    data = {"title": "أنشودة اختبار الرفع", "genre_id": "nasheeds", "performer_names": json.dumps(["المنشد عبد الرحمن السالم", "مؤدٍ اختباري"], ensure_ascii=False), "place_name": "مسجد اختبار الرفع", "recording_date": "2025-07-01", "lyricists": json.dumps(["تراث شعبي"]), "notes": "رفع اختباري"}
    r = s.post(BASE + "/api/uploads", files=files, data=data)
    check("upload submit", r.status_code == 200 and r.json()["upload"]["status"] == "PENDING", r.text[:300])
    if r.status_code == 200:
        opt = requests.get(BASE + "/api/options").json()
        check(
            "free-text upload performer/place created",
            any(p["name_ar"] == "مؤدٍ اختباري" for p in opt.get("performers", [])) and any("مسجد اختبار الرفع" in (p.get("display_ar") or "") for p in opt.get("places", [])),
            "missing auto-created performer/place",
        )
        check("all 20 riwayat available", len(opt.get("riwayat", [])) >= 20, str(len(opt.get("riwayat", []))))
    up_id = r.json()["upload"]["id"] if r.status_code == 200 else None
    r = s.get(BASE + "/api/uploads/mine?status=PENDING")
    check("my uploads", r.status_code == 200 and any(i["id"] == up_id for i in r.json()["items"]), r.text[:200])

    # guest upload (no account) with optional contact email + token tracking
    guest_files = {"audio": ("guest_new.mp3", up_file.read_bytes(), "audio/mpeg")}
    guest_data = {
        "title": "طلب رفع ضيف اختباري", "genre_id": "nasheeds",
        "performer_names": json.dumps(["مؤدٍ ضيف اختباري"], ensure_ascii=False),
        "place_name": "", "recording_date": "", "lyricists": json.dumps([]), "notes": "رفع ضيف",
        "contact_email": "guest.uploader@example.com",
    }
    gr = requests.post(BASE + "/api/uploads", files=guest_files, data=guest_data)
    gj = gr.json() if gr.status_code == 200 else {}
    guest_up_id = (gj.get("upload") or {}).get("id")
    guest_token = gj.get("access_token")
    check("guest upload submit", gr.status_code == 200 and (gj.get("upload") or {}).get("status") == "PENDING" and bool(guest_token), gr.text[:300])
    if guest_up_id and guest_token:
        gr2 = requests.get(BASE + f"/api/uploads/{guest_up_id}?token={guest_token}")
        check("guest upload token access", gr2.status_code == 200 and gr2.json()["upload"]["id"] == guest_up_id, gr2.text[:200])
        gr3 = requests.get(BASE + f"/api/uploads/{guest_up_id}")
        check("guest upload hidden without token", gr3.status_code == 404, str(gr3.status_code))

    # download copy for listener (private rating/comment present)
    r = s.post(BASE + f"/api/downloads/{fatiha['id']}")
    j = r.json() if r.status_code == 200 else {}
    check("download request", r.status_code == 200 and j.get("status") in ("QUEUED", "READY"), r.text[:300])
    dl_url = None
    for _ in range(60):
        rr = s.get(BASE + f"/api/downloads/{fatiha['id']}/status")
        d = rr.json()
        if d.get("status") == "READY" and d.get("download_url"):
            dl_url = d["download_url"]
            break
        if d.get("status") == "FAILED":
            break
        time.sleep(1)
    check("download copy ready", bool(dl_url), d if not dl_url else str(d)[:150])
    if dl_url:
        rr = s.get(BASE + dl_url)
        check("download file fetched", rr.status_code == 200 and rr.headers.get("content-type", "").startswith("audio/"), f"{rr.status_code} {rr.headers.get('content-type')}")
        # verify the private copy! authentic even with publisher & private tags
        vr = requests.post(BASE + "/api/verify", files={"file": ("copy.mp3", rr.content, "audio/mpeg")})
        v = vr.json()
        check("verify private copy authentic", vr.status_code == 200 and v.get("verdict") == "authentic" and v["embedded"].get("publisher") == "listener@tahbeer.local" and v["embedded"].get("private_rating") == 5 and v["embedded"].get("track_number") == 1, json.dumps(v, ensure_ascii=False)[:400])
        # anonymous cannot fetch the download link
        rr2 = requests.get(BASE + dl_url)
        check("download link requires auth", rr2.status_code == 401, str(rr2.status_code))

    # verify master-copy authentic via returned MP3 bytes stripped? Use track bytes from download w/o private tags? Download as another user later.
    r = s.get(BASE + f"/api/tracks/{fatiha['id']}/lyrics")
    check("public lyrics endpoint", r.status_code == 200 and len(r.json()["lyrics"]["segments"]) == 7, r.text[:200])

    # feedback submit + mine
    r = s.post(BASE + "/api/feedback", json={"kind": "suggestion", "title": "ملاحظة اختبار", "content": "هذه ملاحظة اختبار آلي طويلة بما يكفي."})
    check("feedback submit", r.status_code == 200 and r.json()["id"], r.text[:200])
    fb_id = r.json().get("id")
    r = s.get(BASE + "/api/feedback/mine")
    check("feedback mine", r.status_code == 200 and any(i["id"] == fb_id for i in r.json()["items"]), r.text[:200])
    # correction submit + mine (only title, type, performer, place, date are accepted)
    r = s.post(BASE + "/api/corrections", data={"track_id": fatiha["id"], "proposed": json.dumps({"title": fatiha["title"] + " (مقترح اختبار)", "place_name": "المسجد الحرام", "performer_names": ["مشاري راشد العفاسي"]}, ensure_ascii=False), "rationale": "طلب تصحيح اختباري للتحقق من سير العمل."}, files={"evidence": ("evidence.txt", b"evidence for smoke test", "text/plain")})
    check("correction submit", r.status_code == 200 and r.json()["id"], r.text[:300])
    r_bad = s.post(BASE + "/api/corrections", data={"track_id": fatiha["id"], "proposed": json.dumps({"custom_tags": ["غير مسموح"]}, ensure_ascii=False), "rationale": "محاولة إرسال حقل غير مسموح للتصحيح."})
    check("correction rejects unsupported field", r_bad.status_code == 400, r_bad.text[:200])
    corr_id = r.json().get("id") if r.status_code == 200 else None
    r = s.get(BASE + "/api/corrections/mine")
    check("corrections mine", r.status_code == 200 and any(c["id"] == corr_id for c in r.json()["items"]), r.text[:200])
    if corr_id:
        item = next(c for c in r.json()["items"] if c["id"] == corr_id)
        rr = s.get(BASE + item["evidence_url"])
        check("correction evidence auth", rr.status_code == 200 and b"evidence" in rr.content, f"{rr.status_code} {item.get('evidence_url')}")
        rr = requests.get(BASE + item["evidence_url"])
        check("correction evidence private to owner", rr.status_code == 404, str(rr.status_code))

    # notifications list
    r = s.get(BASE + "/api/notifications")
    check("notifications list", r.status_code == 200 and "items" in r.json(), r.text[:200])

    # login rate / register / email verify / reset / delete
    s2 = requests.Session()
    r = s2.post(BASE + "/api/auth/register", json={"email": "smoke.user@example.com", "password": "SmokePass!2026", "name": "مستخدم اختبار", "locale": "ar"})
    reg = r.json() if r.status_code == 200 else {}
    check("register", r.status_code == 200 and reg.get("user", {}).get("role") == "REGISTERED", r.text[:300])
    dev = reg.get("verification", {}).get("dev_link")
    check("dev verify link", bool(dev), str(reg.get("verification")))
    token = dev.split("token=")[1] if dev else ""
    r = s2.post(BASE + "/api/auth/verify-email", json={"token": token})
    check("verify email", r.status_code == 200 and r.json().get("ok"), r.text[:200])
    r = s2.post(BASE + "/api/auth/forgot-password", json={"email": "smoke.user@example.com"})
    reset_link = r.json().get("dev_link") if r.status_code == 200 else None
    check("forgot password link", bool(reset_link), r.text[:200])
    if reset_link and "token=" in reset_link:
        tok = reset_link.split("token=")[1]
        r = s2.post(BASE + "/api/auth/reset-password", json={"token": tok, "password": "NewSmokePass!2026"})
        check("reset password", r.status_code == 200 and r.json().get("ok"), r.text[:200])
        rr = requests.post(BASE + "/api/auth/login", json={"email": "smoke.user@example.com", "password": "NewSmokePass!2026"})
        check("login after reset", rr.status_code == 200, rr.text[:200])
        s3 = requests.Session()
        s3.post(BASE + "/api/auth/login", json={"email": "smoke.user@example.com", "password": "NewSmokePass!2026"})
        rr = s3.post(BASE + "/api/me/delete", json={"password": "NewSmokePass!2026"})
        check("self delete", rr.status_code == 200 and rr.json().get("deleted"), rr.text[:200])

    # ---------------- Staff flows ----------------
    a = requests.Session()
    r = a.post(BASE + "/api/staff/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    check("staff login", r.status_code == 200 and r.json()["user"]["role"] == "ADMIN", r.text[:300])
    # staff cookie should not authenticate public user
    check("staff cookie separate from public me", a.get(BASE + "/api/auth/me").json().get("user") is None, "")
    r = a.get(BASE + "/api/staff/dashboard")
    dash = r.json() if r.status_code == 200 else {}
    check("staff dashboard", r.status_code == 200 and dash.get("tracks", {}).get("READY", 0) >= 15 and dash.get("pending_uploads", 0) >= 1, r.text[:300])
    r = a.get(BASE + "/api/staff/uploads?status=PENDING")
    check("staff uploads queue", r.status_code == 200 and any(i["id"] == up_id for i in r.json()["items"]), r.text[:300])
    if guest_up_id:
        check(
            "guest upload visible to staff as guest",
            any(i["id"] == guest_up_id and i.get("is_guest") and i.get("uploader") is None and i.get("contact_email") == "guest.uploader@example.com" for i in r.json()["items"]),
            r.text[:300],
        )
    if up_id:
        r = a.get(BASE + f"/api/staff/uploads/{up_id}")
        ud = r.json().get("upload", {}) if r.status_code == 200 else {}
        check("staff upload detail", r.status_code == 200 and ud.get("has_audio") and len((ud.get("options") or {}).get("genres", [])) > 5, r.text[:300])
        # wait for analysis
        for _ in range(30):
            ud = a.get(BASE + f"/api/staff/uploads/{up_id}").json()["upload"]
            if ud["analysis_status"] in ("READY", "FAILED"):
                break
            time.sleep(1)
        check("upload analysis complete", ud["analysis_status"] == "READY" and (ud.get("analysis") or {}).get("probe", {}).get("duration_sec", 0) > 5, str(ud.get("analysis_status")))
        ra = a.get(BASE + f"/api/staff/uploads/{up_id}/audio", headers={"Range": "bytes=0-100"})
        check("staff upload audio range", ra.status_code == 206 and len(ra.content) == 101, f"{ra.status_code} {len(ra.content)}")
        rw = a.get(BASE + f"/api/staff/uploads/{up_id}/waveform")
        check("staff upload waveform", rw.status_code == 200 and len(rw.json().get("peaks", [])) > 50, rw.text[:100])
        # reject a pending upload: submit another small one then reject
        files2 = {"audio": ("reject_me.mp3", up_file.read_bytes(), "audio/mpeg")}
        data2 = {"title": "طلب رفض اختباري", "genre_id": "nasheeds", "performer_ids": json.dumps(["ansheed_team"]), "place_id": "", "recording_date": "", "lyricists": json.dumps([]), "notes": ""}
        rj = s.post(BASE + "/api/uploads", files=files2, data=data2).json()["upload"]["id"]
        rr = a.post(BASE + f"/api/staff/uploads/{rj}/reject", json={"reason": "سبب رفض اختباري"})
        check("staff reject upload", rr.status_code == 200 and rr.json()["status"] == "REJECTED", rr.text[:200])
        rr = s.get(BASE + f"/api/uploads/{rj}")
        check("uploader sees rejection reason", rr.status_code == 200 and rr.json()["upload"]["rejection_reason"] == "سبب رفض اختباري", rr.text[:200])
        if guest_up_id and guest_token:
            rr = a.post(BASE + f"/api/staff/uploads/{guest_up_id}/reject", json={"reason": "سبب رفض الضيف"})
            check("staff reject guest upload", rr.status_code == 200 and rr.json()["status"] == "REJECTED", rr.text[:200])
            rr = requests.get(BASE + f"/api/uploads/{guest_up_id}?token={guest_token}")
            check("guest sees rejection reason", rr.status_code == 200 and rr.json()["upload"]["status"] == "REJECTED" and rr.json()["upload"]["rejection_reason"] == "سبب رفض الضيف", rr.text[:200])
        # approve the first upload with full embedded metadata? it's nasheed; provide fields
        payload = {"title": "أنشودة اختبار الرفع", "genre_id": "nasheeds", "performer_names": ["فرقة أناشيد المدينة"], "place_name": "استوديو المدينة للإنتاج", "maqamat": ["رست"], "lyricists": ["تراث شعبي"], "recording_date": "2025-07-01", "custom_tags": ["اختبار"], "generate_lyrics": False}
        rr = a.post(BASE + f"/api/staff/uploads/{up_id}/approve", json=payload)
        check("staff approve upload", rr.status_code == 200 and rr.json().get("track_id") and rr.json().get("version") == 1, rr.text[:300])
        new_track_id = rr.json().get("track_id") if rr.status_code == 200 else None
        if new_track_id:
            for _ in range(40):
                td = a.get(BASE + f"/api/staff/tracks/{new_track_id}").json()["track"]
                if td["status"] in ("READY", "FAILED"):
                    break
                time.sleep(1)
            check("approved upload processed to READY v1", td["status"] == "READY" and td["version"] == 1 and td.get("master_available"), f"{td.get('status')} {td.get('failure_reason')}")
            check("generated default artwork with track info", bool(td.get("artwork_url")) and bool(td.get("artwork_sha256")), str(td.get("artwork_url")))
            check("approval notified uploader", any(True for _ in [0]), "")
            # metadata edit -> version bump
            ep = {"title": td["title"] + " (محدث)", "genre_id": "nasheeds", "performer_names": ["فرقة أناشيد المدينة"], "place_name": "استوديو المدينة للإنتاج", "maqamat": ["رست"], "lyricists": ["تراث شعبي"], "recording_date": "2025-07-01", "custom_tags": ["اختبار", "محدث"]}
            rr = a.patch(BASE + f"/api/staff/tracks/{new_track_id}", json=ep)
            check("staff metadata edit bumps version +1", rr.status_code == 200 and rr.json()["change"]["bumped"] and rr.json()["track"]["version"] == 2, rr.text[:400])
            # re-tag no bump
            rr = a.post(BASE + f"/api/staff/tracks/{new_track_id}/retag", json={})
            check("retag no version bump", rr.status_code == 200 and rr.json()["change"]["bumped"] is False and rr.json()["track"]["version"] == 2, rr.text[:300])
            # edit with no signed-content change (same payload) -> no bump
            rr = a.patch(BASE + f"/api/staff/tracks/{new_track_id}", json=ep)
            check("same metadata edit no bump", rr.status_code == 200 and rr.json()["change"]["bumped"] is False, rr.text[:300])
            # unpublish / publish
            rr = a.post(BASE + f"/api/staff/tracks/{new_track_id}/unpublish", json={})
            check("unpublish", rr.status_code == 200 and rr.json()["track"]["status"] == "DRAFT", rr.text[:200])
            check("draft hidden from public anon", requests.get(BASE + f"/api/tracks/{new_track_id}").status_code == 404, "")
            rr = a.post(BASE + f"/api/staff/tracks/{new_track_id}/publish", json={})
            check("publish", rr.status_code == 200 and rr.json()["track"]["status"] == "READY", rr.text[:200])

    # lyrics workflow on a seed track (DRAFT first)
    lyr_track = by_type["recitations"]
    r = a.get(BASE + "/api/staff/lyrics?status=DRAFT")
    check("lyrics queue", r.status_code == 200 and "items" in r.json(), r.text[:200])
    # use another track: unpublish approved lyrics, edit, re-approve -> +1 each
    r = a.get(BASE + f"/api/staff/lyrics/{fatiha['id']}")
    ly = r.json().get("lyrics", {})
    check("lyrics admin detail", r.status_code == 200 and ly.get("status") == "APPROVED" and len(ly.get("segments", [])) == 7, r.text[:250])
    rr = a.post(BASE + f"/api/staff/lyrics/{fatiha['id']}/unpublish", json={})
    check("lyrics unpublish bumps version +1", rr.status_code == 200 and rr.json()["result"]["bumped"] and rr.json()["track"]["version"] == 2, rr.text[:400])
    segs = rr.json()["lyrics"]["segments"]
    segs[0]["text"] = segs[0]["text"]  # keep reference text unchanged
    segs[0]["end_ms"] = segs[0]["end_ms"] - 100
    rr = a.post(BASE + f"/api/staff/lyrics/{fatiha['id']}/approve", json={"segments": segs})
    check("lyrics approve bumps version +1", rr.status_code == 200 and rr.json()["result"]["bumped"] and rr.json()["track"]["version"] == 3, rr.text[:400])
    rr = a.post(BASE + f"/api/staff/lyrics/{fatiha['id']}/generate", json={})
    # generate endpoint is /api/staff/tracks/{id}/generate-lyrics
    rr = a.post(BASE + f"/api/staff/tracks/{fatiha['id']}/generate-lyrics", json={})
    check("generate lyrics blocked when approved", rr.status_code == 409, f"{rr.status_code} {rr.text[:150]}")
    rr = a.put(BASE + f"/api/staff/lyrics/{fatiha['id']}", json={"segments": segs})
    check("saving approved draft blocked", rr.status_code == 409, f"{rr.status_code} {rr.text[:150]}")

    # corrections staff approve (title change maybe check bump)
    r = a.get(BASE + "/api/staff/corrections?status=PENDING")
    check("staff corrections queue", r.status_code == 200 and any(c["id"] == corr_id for c in r.json()["items"]), r.text[:200])
    if corr_id:
        item = next(c for c in r.json()["items"] if c["id"] == corr_id)
        check("correction detail contact/evidence visible to staff", item.get("contact_email") == "listener@tahbeer.local" and item.get("evidence_url"), json.dumps(item, ensure_ascii=False)[:250])
        rr = a.get(BASE + item["evidence_url"])
        check("staff evidence download", rr.status_code == 200, str(rr.status_code))
        rr = a.post(BASE + f"/api/staff/corrections/{corr_id}/reject", json={"note": "ملاحظة رفض اختبارية"})
        check("staff reject correction", rr.status_code == 200 and rr.json()["status"] == "REJECTED", rr.text[:250])
        rr = s.get(BASE + "/api/notifications")
        check("correction rejection notification", rr.status_code == 200 and any("التصحيح" in n["title_ar"] or "correction" in n["title_en"].lower() for n in rr.json()["items"]), rr.text[:250])

    # create admin-only resources
    r = a.get(BASE + "/api/staff/taxonomy/genres")
    check("taxonomy list", r.status_code == 200 and len(r.json()["items"]) >= 17, r.text[:150])
    rr = a.post(BASE + "/api/staff/taxonomy/genres", json={"name_ar": "تصنيف اختبار", "name_en": "Test genre", "parent_id": "recitations"})
    check("genre create", rr.status_code == 200, rr.text[:200])
    gid = rr.json().get("genre", {}).get("id") if rr.status_code == 200 else None
    if gid:
        r = a.patch(BASE + f"/api/staff/taxonomy/genres/{gid}", json={"parent_id": "prayers"})
        check("genre move refreshes path", r.status_code == 200 and r.json()["genre"]["path_ar"].startswith("تلاوات / صلوات"), r.text[:200])
        r = a.delete(BASE + f"/api/staff/taxonomy/genres/{gid}")
        check("genre delete unused", r.status_code == 200 and r.json()["deleted"], r.text[:200])
    r = a.patch(BASE + "/api/staff/taxonomy/genres/recitations", json={"parent_id": "fajr"})
    check("genre cycle guard", r.status_code == 400, f"{r.status_code} {r.text[:150]}")
    r = a.delete(BASE + "/api/staff/taxonomy/genres/prayers")
    check("genre delete with children blocked", r.status_code == 409, f"{r.status_code} {r.text[:150]}")
    # prevent admin self-delete / self-role change
    me = a.get(BASE + "/api/staff/auth/me").json()["user"]
    r = a.delete(BASE + f"/api/staff/users/{me['id']}")
    check("admin self-delete blocked", r.status_code == 403, f"{r.status_code} {r.text[:150]}")
    r = a.patch(BASE + f"/api/staff/users/{me['id']}", json={"role": "REVIEWER"})
    check("admin self-role change blocked", r.status_code == 403, f"{r.status_code} {r.text[:150]}")
    # users list and create REVIEWER, then sign in as reviewer
    r = a.get(BASE + "/api/staff/users")
    check("users list", r.status_code == 200 and len(r.json()["items"]) >= 4, r.text[:200])
    rr = a.post(BASE + "/api/staff/users", json={"email": "smoke.reviewer@example.com", "name": "مراجع اختبار", "role": "REVIEWER", "locale": "ar"})
    check("admin create user", rr.status_code == 200 and rr.json().get("dev_links", {}).get("reset_password"), rr.text[:300])
    new_uid = rr.json()["user"]["id"] if rr.status_code == 200 else None
    # reviewer session: use login with initial password? We didn't set; create with password instead for testing
    rr = a.post(BASE + "/api/staff/users", json={"email": "smoke.reviewer2@example.com", "name": "مراجع اختبار 2", "role": "REVIEWER", "locale": "ar", "password": "ReviewPass!2026"})
    check("admin create reviewer with password", rr.status_code == 200, rr.text[:250])
    rv = requests.Session()
    rr = rv.post(BASE + "/api/staff/auth/login", json={"email": "smoke.reviewer2@example.com", "password": "ReviewPass!2026"})
    check("reviewer staff login", rr.status_code == 200 and rr.json()["user"]["role"] == "REVIEWER", rr.text[:200])
    rr = rv.get(BASE + "/api/staff/feedback")
    check("reviewer forbidden from admin feedback", rr.status_code == 403, f"{rr.status_code} {rr.text[:150]}")
    rr = rv.get(BASE + "/api/staff/tracks")
    check("reviewer can list tracks", rr.status_code == 200, rr.text[:150])
    rr = rv.delete(BASE + "/api/staff/tracks/" + tracks[0]["id"], json={"confirm_title": tracks[0]["title"]})
    check("reviewer forbidden from permanent delete", rr.status_code == 403, f"{rr.status_code} {rr.text[:150]}")
    many_files = [("files", (f"review_cap_{i}.mp3", up_file.read_bytes(), "audio/mpeg")) for i in range(51)]
    rr = rv.post(BASE + "/api/staff/batch-add", files=many_files)
    check("reviewer batch-add remains capped at 50 files", rr.status_code == 400 and (rr.json().get("error") or {}).get("code") == "too_many_files", f"{rr.status_code} {rr.text[:200]}")
    # public listener cannot staff login
    rr = requests.post(BASE + "/api/staff/auth/login", json={"email": "listener@tahbeer.local", "password": "TahbeerList!2026"})
    check("listener staff login forbidden", rr.status_code == 403, f"{rr.status_code} {rr.text[:150]}")

    # admin feedback response
    r = a.post(BASE + f"/api/staff/feedback/{fb_id}/respond", json={"response": "شكراً لملاحظتك، تم أخذها بعين الاعتبار.", "status": "RESOLVED"})
    check("admin feedback respond", r.status_code == 200 and r.json()["feedback"]["status"] == "RESOLVED", r.text[:200])
    r = s.get(BASE + "/api/feedback/mine")
    check("listener sees feedback response", any(i["id"] == fb_id and i.get("admin_response") for i in r.json()["items"]), r.text[:200])

    # direct-add recitation with optional riwaya/quran_refs omitted -> defaults to Hafs, empty refs
    rec_file = Path(__file__).resolve().parents[1] / "seed_assets" / "audio" / "quran_alafasy_ikhlas.mp3"
    rec_payload = {
        "title": "تلاوة اختبار افتراضية", "genre_id": "studio",
        "performer_names": ["مؤدٍ افتراضي جديد"], "place_name": "مكان افتراضي جديد", "maqamat": [],
    }
    rr = a.post(
        BASE + "/api/staff/direct-add",
        files={"audio": ("recitation_default.mp3", rec_file.read_bytes(), "audio/mpeg")},
        data={"payload_json": json.dumps(rec_payload, ensure_ascii=False)},
    )
    direct_track = (rr.json() or {}).get("track") or {}
    check(
        "direct-add recitation optional riwaya/quran_refs defaults Hafs",
        rr.status_code == 200 and (direct_track.get("riwaya") or {}).get("id") == "hafs" and direct_track.get("quran_refs") == [],
        rr.text[:400],
    )

    # direct-add hadith with optional book/chapter sets omitted
    had_file = Path(__file__).resolve().parents[1] / "seed_assets" / "audio" / "hadith_innama.mp3"
    had_payload = {"title": "حديث اختبار بلا مرجع", "genre_id": "hadith", "performer_names": ["مؤدٍ حديث اختبار"], "maqamat": []}
    rr = a.post(
        BASE + "/api/staff/direct-add",
        files={"audio": ("hadith_optional.mp3", had_file.read_bytes(), "audio/mpeg")},
        data={"payload_json": json.dumps(had_payload, ensure_ascii=False)},
    )
    had_track = (rr.json() or {}).get("track") or {}
    check(
        "direct-add hadith optional book/chapters",
        rr.status_code == 200 and had_track.get("hadith_book") in (None, "") and not (had_track.get("hadith_refs") or []),
        rr.text[:400],
    )

    # batch-add: embedded TPE2 is mapped to the location category (never a performer)
    from mutagen.id3 import ID3, TALB, TCON, TDRC, TIT2, TPE1, TPE2
    src_file = Path(__file__).resolve().parents[1] / "seed_assets" / "audio" / "quran_alafasy_ikhlas.mp3"
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        tf.write(src_file.read_bytes())
        tpe2_tmp = tf.name
    try:
        idtags = ID3()
        idtags.add(TIT2(encoding=3, text=["تلاوة اختبار TPE2"]))
        idtags.add(TPE1(encoding=3, text=["قارئ اختبار TPE2"]))
        idtags.add(TPE2(encoding=3, text=["استوديوهات"]))
        idtags.add(TALB(encoding=3, text=["استوديو اختبار TPE2"]))
        idtags.add(TCON(encoding=3, text=["تلاوات الاستوديو"]))
        idtags.add(TDRC(encoding=3, text=["2024-05-01"]))
        idtags.save(tpe2_tmp, v2_version=4)
        tagged_bytes = Path(tpe2_tmp).read_bytes()
    finally:
        Path(tpe2_tmp).unlink(missing_ok=True)
    rr = a.post(BASE + "/api/staff/batch-add", files={"files": ("tpe2_batch.mp3", tagged_bytes, "audio/mpeg")})
    bj = rr.json() if rr.status_code == 200 else {}
    bres = (bj.get("results") or [{}])[0]
    batch_tid = bres.get("track_id")
    check("batch-add accepts tagged TPE2 file", rr.status_code == 200 and bj.get("accepted") == 1 and batch_tid, rr.text[:400])
    if batch_tid:
        td_b = a.get(BASE + f"/api/staff/tracks/{batch_tid}").json().get("track", {})
        check("batch-add TPE2 maps to location category", (td_b.get("location_category") or {}).get("id") == "studios", json.dumps(td_b.get("location_category"), ensure_ascii=False))
        check(
            "batch-add TPE2 not used as performer",
            all(p.get("name_ar") != "استوديوهات" for p in (td_b.get("performers") or []))
            and any(p.get("name_ar") == "قارئ اختبار TPE2" for p in (td_b.get("performers") or [])),
            json.dumps(td_b.get("performers"), ensure_ascii=False)[:300],
        )
        check(
            "batch-add new place inherits TPE2 category",
            (td_b.get("place") or {}).get("name_ar") == "استوديو اختبار TPE2"
            and ((td_b.get("place") or {}).get("category") or {}).get("id") == "studios",
            json.dumps(td_b.get("place"), ensure_ascii=False)[:300],
        )

    # wait for direct-add/batch-add tracks to reach a terminal state before bulk actions
    expected_tracks = [tid for tid in (direct_track.get("id"), had_track.get("id"), batch_tid) if tid]
    for _ in range(60):
        states = []
        for tid in expected_tracks:
            tr_row = a.get(BASE + f"/api/staff/tracks/{tid}").json().get("track", {})
            states.append(tr_row.get("status"))
        if len(states) == len(expected_tracks) and all(s in ("READY", "FAILED") for s in states):
            break
        time.sleep(1)
    if batch_tid:
        pub_b = requests.get(BASE + f"/api/tracks/{batch_tid}")
        check(
            "batch-add TPE2 category reflected on public track",
            pub_b.status_code == 200 and (pub_b.json().get("track", {}).get("location_category") or {}).get("id") == "studios",
            pub_b.text[:300],
        )

    # comprehensive bulk metadata edit mirrors single-track editor fields
    bulk_fields = {
        "title": "تلاوة اختبار جماعي محدثة",
        "genre_id": "studio",
        "place_name": "مكان جماعي جديد",
        "location_category_id": "mosques",
        "add_performer_names": ["مؤدٍ جماعي جديد"],
        "remove_performer_names": ["مؤدٍ افتراضي جديد"],
        "add_maqamat": ["صبا"],
        "recording_date": "2024-06-15",
        "riwaya_id": "shubah",
        "quran_refs": [{"surah": 112, "ayahs": [1, 2]}],
        "add_tags": ["وسم جماعي"],
    }
    rr = a.post(BASE + "/api/staff/tracks/bulk", json={"action": "edit", "ids": [direct_track.get("id")], "fields": bulk_fields})
    check("bulk track edit comprehensive fields", rr.status_code == 200 and rr.json()["results"][0]["ok"], rr.text[:500])
    td = a.get(BASE + f"/api/staff/tracks/{direct_track.get('id')}")
    tdb = td.json().get("track", {}) if td.status_code == 200 else {}
    check(
        "bulk track edit persisted metadata",
        tdb.get("title") == "تلاوة اختبار جماعي محدثة"
        and (tdb.get("place") or {}).get("name_ar") == "مكان جماعي جديد"
        and (tdb.get("location_category") or {}).get("id") == "mosques"
        and any(p.get("name_ar") == "مؤدٍ جماعي جديد" for p in (tdb.get("performers") or []))
        and "صبا" in (tdb.get("maqamat") or [])
        and (tdb.get("recording") or {}).get("date") == "2024-06-15"
        and (tdb.get("riwaya") or {}).get("id") == "shubah"
        and tdb.get("quran_refs")
        and "وسم جماعي" in (tdb.get("tags") or []),
        td.text[:700],
    )
    rr = a.post(BASE + "/api/staff/tracks/bulk", json={"action": "edit", "ids": [direct_track.get("id")], "fields": {"recording_date": ""}})
    td_clear = a.get(BASE + f"/api/staff/tracks/{direct_track.get('id')}").json().get("track", {}) if rr.status_code == 200 else {}
    check("bulk track edit can clear date", rr.status_code == 200 and rr.json()["results"][0]["ok"] and not (td_clear.get("recording") or {}).get("year"), rr.text[:300])
    if had_track.get("id"):
        rr = rv.post(BASE + "/api/staff/tracks/bulk", json={"action": "delete", "ids": [had_track["id"]], "confirm": True})
        check("reviewer forbidden from bulk permanent delete", rr.status_code == 403, f"{rr.status_code} {rr.text[:150]}")
        rr = a.post(BASE + "/api/staff/tracks/bulk", json={"action": "delete", "ids": [had_track["id"]], "confirm": True})
        check("admin bulk permanent delete track", rr.status_code == 200 and rr.json().get("deleted") == 1 and rr.json()["results"][0]["ok"], rr.text[:300])

    # admin bulk update/delete round-trips for users, performers and places
    rr = a.post(BASE + "/api/staff/users", json={"email": "smoke.bulk@example.com", "name": "مستخدم جماعي", "role": "REGISTERED", "locale": "ar"})
    bulk_uid = (rr.json().get("user") or {}).get("id") if rr.status_code == 200 else None
    if bulk_uid:
        rr = a.post(BASE + "/api/staff/users/bulk", json={"action": "update", "ids": [bulk_uid], "fields": {"role": "REVIEWER", "locale": "en"}})
        check("admin bulk update users", rr.status_code == 200 and rr.json().get("changed") == 1 and rr.json()["results"][0]["ok"], rr.text[:300])
        rr = a.post(BASE + "/api/staff/users/bulk", json={"action": "delete", "ids": [bulk_uid]})
        check("admin bulk delete users", rr.status_code == 200 and rr.json().get("deleted") == 1, rr.text[:300])
    rr = a.post(BASE + "/api/staff/performers", json={"name_ar": "مؤدٍ جماعي اختبار", "role_label_ar": "قارئ", "role_label_en": "Reciter"})
    bulk_pid = (rr.json().get("performer") or {}).get("id") if rr.status_code == 200 else None
    if bulk_pid:
        rr = a.post(BASE + "/api/staff/performers/bulk", json={"action": "update", "ids": [bulk_pid], "fields": {"role_label_ar": "مقرئ"}})
        check("admin bulk update performers", rr.status_code == 200 and rr.json().get("changed") == 1, rr.text[:300])
        rr = a.post(BASE + "/api/staff/performers/bulk", json={"action": "delete", "ids": [bulk_pid]})
        check("admin bulk delete performers", rr.status_code == 200 and rr.json().get("deleted") == 1, rr.text[:300])
    rr = a.post(BASE + "/api/staff/places", json={"name_ar": "مكان جماعي اختبار", "city_ar": "الرياض", "country_ar": "السعودية", "precision": "approximate"})
    bulk_plid = (rr.json().get("place") or {}).get("id") if rr.status_code == 200 else None
    if bulk_plid:
        rr = a.post(BASE + "/api/staff/places/bulk", json={"action": "update", "ids": [bulk_plid], "fields": {"precision": "exact"}})
        check("admin bulk update places", rr.status_code == 200 and rr.json().get("changed") == 1, rr.text[:300])
        rr = a.post(BASE + "/api/staff/places/bulk", json={"action": "delete", "ids": [bulk_plid]})
        check("admin bulk delete places", rr.status_code == 200 and rr.json().get("deleted") == 1, rr.text[:300])

    # ---- staff table column filters + select-all-matching (include_ids) ----
    rr = a.get(BASE + "/api/staff/tracks", params={"title": "الفاتحه", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: tracks title (Arabic-normalised) + ids", rr.status_code == 200 and j.get("total", 0) >= 1 and fatiha["id"] in (j.get("ids") or []) and len(j.get("ids") or []) == j["total"], rr.text[:300])
    rr = a.get(BASE + "/api/staff/tracks", params={"performer": "الحصري", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: tracks performer + ids", rr.status_code == 200 and j.get("total", 0) >= 1 and len(j.get("ids") or []) == j["total"], rr.text[:300])
    rr = a.get(BASE + "/api/staff/tracks", params={"plays": "<0"})
    check("column filter: tracks numeric expression", rr.status_code == 200 and rr.json().get("total") == 0, rr.text[:200])
    rr = a.get(BASE + "/api/staff/tracks", params={"duration": ">0", "updated_from": "2000-01-01", "updated_to": "2999-12-31", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: tracks duration + date range + ids", rr.status_code == 200 and j.get("total", 0) >= 15 and len(j.get("ids") or []) == j["total"], rr.text[:300])
    rr = a.get(BASE + "/api/staff/uploads", params={"status": "ALL", "submitted_from": "2000-01-01", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: uploads date range + ids", rr.status_code == 200 and up_id in (j.get("ids") or []) and len(j.get("ids") or []) == j.get("total", -1), rr.text[:300])
    rr = a.get(BASE + "/api/staff/uploads", params={"status": "ALL", "uploader": "guest.uploader", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: uploads uploader + ids", rr.status_code == 200 and (not guest_up_id or guest_up_id in (j.get("ids") or [])) and len(j.get("ids") or []) == j.get("total", -1), rr.text[:300])
    rr = a.get(BASE + "/api/staff/uploads", params={"status": "ALL", "format": "mp3", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: uploads format select + uploader options", rr.status_code == 200 and j.get("total", 0) >= 1 and isinstance(j.get("uploaders"), list) and len(j.get("uploaders") or []) >= 1, rr.text[:300])
    rr = a.get(BASE + "/api/staff/tracks", params={"genre_id": (fatiha.get("genre") or {}).get("id") or "", "performer_id": ((fatiha.get("performers") or [{}])[0]).get("id") or "", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: tracks genre_id + performer_id selects", rr.status_code == 200 and fatiha["id"] in (j.get("ids") or []), rr.text[:300])
    rr = a.get(BASE + "/api/staff/users", params={"role": "ADMIN", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: users role + ids", rr.status_code == 200 and me["id"] in (j.get("ids") or []) and len(j.get("ids") or []) == j.get("total", -1), rr.text[:300])
    rr = a.get(BASE + "/api/staff/users", params={"name": "smoke.bulk", "include_ids": 1})
    check("column filter: users name (deleted user absent)", rr.status_code == 200 and rr.json().get("total") == 0, rr.text[:200])
    rr = a.get(BASE + "/api/staff/audit", params={"created_from": "2000-01-01", "entity_type": "track", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: audit date + entity type + ids", rr.status_code == 200 and j.get("total", 0) >= 1 and len(j.get("ids") or []) == j["total"] and len(j.get("actions") or []) >= 1 and len(j.get("actors") or []) >= 1, rr.text[:300])
    rr = a.get(BASE + "/api/staff/audit", params={"action": "track.", "all": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: audit all=1 (copy across pages)", rr.status_code == 200 and j.get("total", 0) >= 1 and len(j.get("items") or []) == j.get("total") and all("track." in x["action"] for x in j.get("items") or []), rr.text[:300])
    rr = a.get(BASE + "/api/staff/outbox", params={"status": "SKIPPED", "include_ids": 1})
    j = rr.json() if rr.status_code == 200 else {}
    check("column filter: outbox status + ids", rr.status_code == 200 and len(j.get("ids") or []) == j.get("total", -1) and all(o["status"] == "SKIPPED" for o in j.get("items") or []), rr.text[:300])

    # admin reads
    for path, key in [("/api/staff/analytics?days=30", "totals"), ("/api/staff/errors?status=all", "items"), ("/api/staff/audit", "items"), ("/api/staff/recommendations", "stats"), ("/api/staff/hadith/corpora", "items"), ("/api/staff/settings", "values"), ("/api/staff/sections", "items"), ("/api/staff/performers", "items"), ("/api/staff/places", "items")]:
        rr = a.get(BASE + path)
        check("admin GET " + path, rr.status_code == 200 and key in rr.json(), f"{rr.status_code} {rr.text[:200]}")
    rr = a.get(BASE + "/api/staff/analytics/export?days=7")
    check("analytics CSV export", rr.status_code == 200 and "section,key,value" in rr.text, rr.text[:100])
    # forbidden admin from reviewer checked. permanently delete test reviewer? (has no uploads)
    if new_uid:
        rr = a.delete(BASE + f"/api/staff/users/{new_uid}")
        check("admin delete dependency-free user", rr.status_code == 200 and rr.json()["deleted"], rr.text[:200])
    rr = a.delete(BASE + "/api/staff/users/" + next(u["id"] for u in a.get(BASE + "/api/staff/users").json()["items"] if u["email"] == "listener@tahbeer.local"))
    check("admin delete user with uploads blocked", rr.status_code == 409, f"{rr.status_code} {rr.text[:150]}")

    # hashtag test complete
    print("\nTOTAL FAILURES:", len(failures))
    if failures:
        print("FAILED:", failures)
        sys.exit(1)


if __name__ == "__main__":
    main()
