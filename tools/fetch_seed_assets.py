"""Fetch / synthesise tiny demo audio assets for Tahbeer's first-run seed catalog.

- Quran ayah clips: everyayah.com (free public recitation archive)
- Adhan clip: islamcan.com free adhan audio
- Nasheed / Hidaa / Duaa / Hadith demo clips: Arabic neural TTS (edge-tts, free)

Run at development time only; the deployed app never calls these services.
Outputs seed_assets/audio/*.mp3 + seed_assets/manifest.json.
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "seed_assets"
AUDIO = ASSETS / "audio"
AUDIO.mkdir(parents=True, exist_ok=True)
FFMPEG = os.getenv("TAHBEER_FFMPEG", "ffmpeg")
FFPROBE = os.getenv("TAHBEER_FFPROBE", "ffprobe")
QURAN = json.loads((ASSETS / "quran-uthmani.json").read_text(encoding="utf-8"))["data"]["surahs"]


def probe_duration(path: str | Path) -> float:
    out = subprocess.check_output([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(path)], text=True)
    return float(out.strip())


def concat_files(inputs: list[Path], output: Path) -> None:
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-y"]
    for p in inputs:
        cmd += ["-i", str(p)]
    filters = "".join(f"[{i}:a:0]" for i in range(len(inputs))) + f"concat=n={len(inputs)}:v=0:a=1[out]"
    cmd += ["-filter_complex", filters, "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "1", str(output)]
    subprocess.run(cmd, check=True)


def download(url: str, dest: Path, retries: int = 4) -> None:
    last = None
    for attempt in range(retries):
        try:
            with httpx.Client(follow_redirects=True, timeout=40.0) as client:
                r = client.get(url)
                r.raise_for_status()
                dest.write_bytes(r.content)
                return
        except Exception as exc:
            last = exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"download failed: {url}: {last}")


QURAN_ASSETS = {
    "quran_alafasy_fatiha": ("Alafasy_128kbps", 1),
    "quran_alafasy_ikhlas": ("Alafasy_128kbps", 112),
    "quran_husary_falaq": ("Husary_128kbps", 113),
    "quran_husary_kawthar": ("Husary_128kbps", 108),
    "quran_abdulbasit_fatiha": ("Abdul_Basit_Murattal_192kbps", 1),
    "quran_abdulbasit_duha": ("Abdul_Basit_Murattal_192kbps", 93),
    "quran_maher_ikhlas": ("MaherAlMuaiqly128kbps", 112),
    "quran_sudais_falaq": ("Abdurrahmaan_As-Sudais_192kbps", 113),
}


def fetch_quran_asset(key: str, reciter: str, surah_no: int) -> dict:
    surah = next(s for s in QURAN if s["number"] == surah_no)
    tmp = Path(tempfile.mkdtemp(prefix=f"tb_{key}_"))
    parts: list[Path] = []
    durs: list[float] = []
    try:
        for ayah in surah["ayahs"]:
            n = ayah["numberInSurah"]
            dest = tmp / f"{surah_no:03d}{n:03d}.mp3"
            download(f"https://everyayah.com/data/{reciter}/{surah_no:03d}{n:03d}.mp3", dest)
            parts.append(dest)
            durs.append(probe_duration(dest))
        out = AUDIO / f"{key}.mp3"
        concat_files(parts, out)
        final_dur = probe_duration(out)
        scale = final_dur / sum(durs)
        segments = []
        cur = 0.0
        for ayah, d in zip(surah["ayahs"], durs):
            start = cur
            cur += d
            segments.append({
                "start_ms": int(round(start * scale * 1000)),
                "end_ms": int(round(cur * scale * 1000)),
                "text": ayah["text"],
                "surah": surah_no,
                "ayah": ayah["numberInSurah"],
                "source": "quran_ayah_clips",
                "confidence": 0.98,
            })
        print(key, "->", round(final_dur, 2), "s", len(segments), "ayahs")
        return {"file": f"audio/{key}.mp3", "duration": round(final_dur, 3), "segments": segments, "kind": "quran", "surah": surah_no}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


TTS_ASSETS = {
    "nasheed_talaa_al_badr": {
        "voice": "ar-SA-HamedNeural", "rate": "-12%",
        "lines": [
            {"text": "طَلَعَ البَدْرُ عَلَيْنَا مِنْ ثَنِيَّاتِ الوَدَاعِ"},
            {"text": "وَجَبَ الشُّكْرُ عَلَيْنَا مَا دَعَا لِلَّهِ دَاعِ"},
            {"text": "أَيُّهَا المَبْعُوثُ فِينَا جِئْتَ بِالأَمْرِ المُطَاعِ"},
            {"text": "جِئْتَ شَرَّفْتَ المَدِينَةَ مَرْحَبًا يَا خَيْرَ دَاعِ"},
        ],
    },
    "nasheed_ya_tayba": {
        "voice": "ar-SA-HamedNeural", "rate": "-14%",
        "lines": [
            {"text": "يَا طَيْبَةَ يَا طَيْبَةَ يَا طَيْبَةَ يَا طَيْبَةَ"},
            {"text": "يَا طَيْبَةَ يَا طَيْبَةَ يَا طَيْبَةَ يَا طَيْبَةَ"},
            {"text": "مَنْ جَاءَكِ بِالشَّوْقِ وَزَارَ قَبْرَ النَّبِيِّ"},
            {"text": "صَلَّى عَلَيْهِ اللهُ وَسَلَّمَ مَا غَرَّدَ طَيْرُ الحِمَى"},
        ],
    },
    "nasheed_ya_rab_salli": {
        "voice": "ar-AE-HamdanNeural", "rate": "-10%",
        "lines": [
            {"text": "يَا رَبِّ صَلِّ عَلَى مُحَمَّدْ"},
            {"text": "مَا سَارَ سَارٍ فِي البَرِّ وَالبَحْرِ"},
            {"text": "يَا رَبِّ صَلِّ عَلَى مُحَمَّدْ"},
            {"text": "خَيْرِ البَرَايَا وَخَيْرِ مَنْ سَارَا"},
        ],
    },
    "hidaa_ya_hadi_al_ees": {
        "voice": "ar-SA-HamedNeural", "rate": "-8%",
        "lines": [
            {"text": "يَا حَادِيَ العِيسِ قِفْ بِنَا فِي طَلَلْ"},
            {"text": "وَاذْكُرْ لَنَا مَنْ كَانَ فِي ذَاكَ الطَّلَلْ"},
            {"text": "يَا حَادِيَ العِيسِ عَلَى الرَّمْلِ غَنِّ"},
            {"text": "وَاذْكُرِ المَاضِي وَأَيَّامَ التَّلَاقِي"},
        ],
    },
    "duaa_qunut": {
        "voice": "ar-SA-HamedNeural", "rate": "-12%",
        "lines": [
            {"text": "اللَّهُمَّ إِنَّا نَسْتَعِينُكَ وَنَسْتَغْفِرُكَ وَنُؤْمِنُ بِكَ"},
            {"text": "وَنَتَوَكَّلُ عَلَيْكَ وَنُثْنِي عَلَيْكَ الخَيْرَ كُلَّهُ"},
            {"text": "نَشْكُرُكَ وَلَا نَكْفُرُكَ وَنَخْلَعُ وَنَتْرُكُ مَنْ يَفْجُرُكَ"},
            {"text": "اللَّهُمَّ إِيَّاكَ نَعْبُدُ وَلَكَ نُصَلِّي وَنَسْجُدُ"},
            {"text": "وَإِلَيْكَ نَسْعَى وَنَحْفِدُ نَرْجُو رَحْمَتَكَ وَنَخْشَى عَذَابَكَ"},
            {"text": "إِنَّ عَذَابَكَ بِالكَافِرِينَ مُلْحَقٌ"},
        ],
    },
    "duaa_safar": {
        "voice": "ar-SA-HamedNeural", "rate": "-10%",
        "lines": [
            {"text": "اللهُ أَكْبَرُ، اللهُ أَكْبَرُ، اللهُ أَكْبَرُ"},
            {"text": "سُبْحَانَ الَّذِي سَخَّرَ لَنَا هَذَا وَمَا كُنَّا لَهُ مُقْرِنِينَ"},
            {"text": "وَإِنَّا إِلَى رَبِّنَا لَمُنْقَلِبُونَ"},
            {"text": "اللَّهُمَّ إِنَّا نَسْأَلُكَ فِي سَفَرِنَا هَذَا البِرَّ وَالتَّقْوَى"},
            {"text": "وَمِنَ العَمَلِ مَا تَرْضَى، اللَّهُمَّ هَوِّنْ عَلَيْنَا سَفَرَنَا هَذَا"},
            {"text": "وَاطْوِ عَنَّا بُعْدَهُ، اللَّهُمَّ أَنْتَ الصَّاحِبُ فِي السَّفَرِ"},
            {"text": "وَأَنْتَ الخَلِيفَةُ فِي الأَهْلِ، اللَّهُمَّ إِنِّي أَعُوذُ بِكَ"},
            {"text": "مِنْ وَعْثَاءِ السَّفَرِ وَكَآبَةِ المَنْظَرِ وَسُوءِ المُنْقَلَبِ"},
            {"text": "فِي المَالِ وَالأَهْلِ"},
        ],
    },
    "hadith_innama": {
        "voice": "ar-SA-HamedNeural", "rate": "-8%",
        "lines": [
            {"text": "عَنْ أَمِيرِ المُؤْمِنِينَ أَبِي حَفْصٍ عُمَرَ بْنِ الخَطَّابِ رَضِيَ اللهُ عَنْهُ قَالَ: سَمِعْتُ رَسُولَ اللهِ ﷺ يَقُولُ:", "chapter": "باب الأعمال بالنية", "hadith_number": 1},
            {"text": "إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ، وَإِنَّمَا لِكُلِّ امْرِئٍ مَا نَوَى", "chapter": "باب الأعمال بالنية", "hadith_number": 1},
            {"text": "فَمَنْ كَانَتْ هِجْرَتُهُ إِلَى اللهِ وَرَسُولِهِ فَهِجْرَتُهُ إِلَى اللهِ وَرَسُولِهِ", "chapter": "باب الأعمال بالنية", "hadith_number": 1},
            {"text": "وَمَنْ كَانَتْ هِجْرَتُهُ إِلَى دُنْيَا يُصِيبُهَا أَوِ امْرَأَةٍ يَنْكِحُهَا فَهِجْرَتُهُ إِلَى مَا هَاجَرَ إِلَيْهِ. رَوَاهُ البُخَارِيُّ وَمُسْلِمٌ", "chapter": "باب الأعمال بالنية", "hadith_number": 1},
            {"text": "وَعَنْ أَبِي رُقَيَّةَ تَمِيمِ بْنِ أَوْسٍ الدَّارِيِّ رَضِيَ اللهُ عَنْهُ أَنَّ النَّبِيَّ ﷺ قَالَ:", "chapter": "باب النصيحة", "hadith_number": 2},
            {"text": "الدِّينُ النَّصِيحَةُ، قُلْنَا: لِمَنْ؟ قَالَ: لِلَّهِ وَلِكِتَابِهِ وَلِرَسُولِهِ وَلِأَئِمَّةِ المُسْلِمِينَ وَعَامَّتِهِمْ. رَوَاهُ مُسْلِمٌ", "chapter": "باب النصيحة", "hadith_number": 2},
        ],
    },
    "hadith_adab": {
        "voice": "ar-EG-ShakirNeural", "rate": "-8%",
        "lines": [
            {"text": "عَنْ أَبِي هُرَيْرَةَ رَضِيَ اللهُ عَنْهُ أَنَّ رَسُولَ اللهِ ﷺ قَالَ:", "chapter": "باب حفظ اللسان", "hadith_number": 3},
            {"text": "مَنْ كَانَ يُؤْمِنُ بِاللهِ وَاليَوْمِ الآخِرِ فَلْيَقُلْ خَيْرًا أَوْ لِيَصْمُتْ", "chapter": "باب حفظ اللسان", "hadith_number": 3},
            {"text": "وَمَنْ كَانَ يُؤْمِنُ بِاللهِ وَاليَوْمِ الآخِرِ فَلْيُكْرِمْ جَارَهُ", "chapter": "باب حفظ اللسان", "hadith_number": 3},
            {"text": "وَمَنْ كَانَ يُؤْمِنُ بِاللهِ وَاليَوْمِ الآخِرِ فَلْيُكْرِمْ ضَيْفَهُ. رَوَاهُ البُخَارِيُّ وَمُسْلِمٌ", "chapter": "باب حفظ اللسان", "hadith_number": 3},
            {"text": "وَعَنْ أَبِي سَعِيدٍ سَعْدِ بْنِ مَالِكِ بْنِ سِنَانٍ الخُدْرِيِّ رَضِيَ اللهُ عَنْهُ أَنَّ رَسُولَ اللهِ ﷺ قَالَ:", "chapter": "باب لا ضرر ولا ضرار", "hadith_number": 4},
            {"text": "لَا ضَرَرَ وَلَا ضِرَارَ. حَدِيثٌ حَسَنٌ، رَوَاهُ ابْنُ مَاجَهْ وَالدَّارَقُطْنِيُّ", "chapter": "باب لا ضرر ولا ضرار", "hadith_number": 4},
        ],
    },
    "hadith_lisan": {
        "voice": "ar-SA-HamedNeural", "rate": "-8%",
        "lines": [
            {"text": "عَنْ أَبِي هُرَيْرَةَ رَضِيَ اللهُ عَنْهُ أَنَّ رَسُولَ اللهِ ﷺ قَالَ:", "chapter": "باب حفظ اللسان", "hadith_number": 3},
            {"text": "مَنْ كَانَ يُؤْمِنُ بِاللهِ وَاليَوْمِ الآخِرِ فَلْيَقُلْ خَيْرًا أَوْ لِيَصْمُتْ", "chapter": "باب حفظ اللسان", "hadith_number": 3},
            {"text": "وَمَنْ كَانَ يُؤْمِنُ بِاللهِ وَاليَوْمِ الآخِرِ فَلْيُكْرِمْ جَارَهُ", "chapter": "باب حفظ اللسان", "hadith_number": 3},
            {"text": "وَمَنْ كَانَ يُؤْمِنُ بِاللهِ وَاليَوْمِ الآخِرِ فَلْيُكْرِمْ ضَيْفَهُ. رَوَاهُ البُخَارِيُّ وَمُسْلِمٌ", "chapter": "باب حفظ اللسان", "hadith_number": 3},
        ],
    },
}


async def synth_line(text: str, voice: str, rate: str, dest: Path) -> None:
    import edge_tts

    last = None
    for attempt in range(4):
        try:
            comm = edge_tts.Communicate(text, voice, rate=rate)
            await comm.save(str(dest))
            if dest.exists() and dest.stat().st_size > 800:
                return
        except Exception as exc:
            last = exc
            await asyncio.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"TTS failed for line: {text[:30]}…: {last}")


async def fetch_tts_asset(key: str, spec: dict) -> dict:
    tmp = Path(tempfile.mkdtemp(prefix=f"tb_{key}_"))
    try:
        parts: list[Path] = []
        durs: list[float] = []
        for idx, line in enumerate(spec["lines"]):
            p = tmp / f"line_{idx:02d}.mp3"
            await synth_line(line["text"], spec["voice"], spec.get("rate", "+0%"), p)
            parts.append(p)
            durs.append(probe_duration(p))
        out = AUDIO / f"{key}.mp3"
        concat_files(parts, out)
        final_dur = probe_duration(out)
        scale = final_dur / sum(durs)
        segments = []
        cur = 0.0
        for line, d in zip(spec["lines"], durs):
            start = cur
            cur += d
            seg = {"start_ms": int(round(start * scale * 1000)), "end_ms": int(round(cur * scale * 1000)), "text": line["text"], "source": "demo_tts", "confidence": 0.93}
            for k in ("surah", "ayah", "chapter", "hadith_number"):
                if k in line:
                    seg[k] = line[k]
            segments.append(seg)
        print(key, "->", round(final_dur, 2), "s", len(segments), "lines")
        return {"file": f"audio/{key}.mp3", "duration": round(final_dur, 3), "segments": segments, "kind": "tts"}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


async def main_async() -> None:
    manifest_path = ASSETS / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {"assets": {}}
    assets = manifest.setdefault("assets", {})
    only = set(sys.argv[1:])

    for key, (reciter, surah) in QURAN_ASSETS.items():
        if only and key not in only:
            continue
        if key in assets and (ASSETS / assets[key]["file"]).exists():
            print("skip existing", key)
            continue
        assets[key] = fetch_quran_asset(key, reciter, surah)
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    if not only or "adhan_maghrib" in only:
        if "adhan_maghrib" not in assets:
            out = AUDIO / "adhan_maghrib.mp3"
            download("https://www.islamcan.com/audio/adhan/azan1.mp3", out)
            dur = probe_duration(out)
            assets["adhan_maghrib"] = {"file": "audio/adhan_maghrib.mp3", "duration": round(dur, 3), "kind": "adhan", "segments": None, "source_note": "islamcan.com free adhan clip"}
            print("adhan_maghrib ->", round(dur, 2), "s")
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    for key, spec in TTS_ASSETS.items():
        if only and key not in only:
            continue
        if key in assets and (ASSETS / assets[key]["file"]).exists():
            print("skip existing", key)
            continue
        assets[key] = await fetch_tts_asset(key, spec)
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    print("manifest assets:", len(assets))


if __name__ == "__main__":
    asyncio.run(main_async())
