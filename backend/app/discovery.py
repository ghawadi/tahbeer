"""Trending scores and explainable hybrid recommendations.

Sources: co-listening, content similarity and trending fallback. Recent plays
are excluded, results are ranked by source/recency/completion/popularity,
diversified by genre and place ("album"), cached for ~6 hours and rebuilt
periodically or manually by admins.
"""
from __future__ import annotations

import json
import logging
import math
import sqlite3
import time
from datetime import datetime, timedelta, timezone

from .config import settings
from .db import connect, db, get_setting, j, now_iso, one, pj, rows, scalar, set_setting
from .utils import iso, now_utc, parse_iso

log = logging.getLogger("tahbeer.discovery")

REC_TTL_HOURS = 6
MAX_RECS_PER_USER = 12


def _sources(conn) -> dict[str, bool]:
    return {
        "co_listening": bool(get_setting("rec_source_co_listening", True, conn)),
        "content": bool(get_setting("rec_source_content", True, conn)),
        "trending": bool(get_setting("rec_source_trending", True, conn)),
    }


# ---------------------------------------------------------------------------
# Trending
# ---------------------------------------------------------------------------
def compute_trending_scores(conn=None) -> dict:
    """14-day decaying listening score: bounded per-flush contribution with a
    7-day half-life, plus a small unique-listener boost."""
    own = conn is None
    if own:
        conn = connect()
    try:
        window_days = int(get_setting("trending_window_days", 14, conn) or 14)
        cutoff = iso(now_utc() - timedelta(days=window_days))
        events = rows(conn, "SELECT track_id, delta_seconds, completion, counted_play, created_at, session_id FROM listening_events WHERE created_at >= ?", (cutoff,))
        now = now_utc()
        scores: dict[str, float] = {}
        sessions: dict[str, set[str]] = {}
        for e in events:
            created = parse_iso(e["created_at"]) or now
            age_days = max(0.0, (now - created).total_seconds() / 86400.0)
            decay = 0.5 ** (age_days / 7.0)
            delta = max(0.0, min(120.0, float(e.get("delta_seconds") or 0.0)))
            base = min(1.0, delta / 25.0)
            if e.get("counted_play"):
                base += 0.25
            if float(e.get("completion") or 0) >= 0.9:
                base += 0.2
            scores[e["track_id"]] = scores.get(e["track_id"], 0.0) + base * decay
            sessions.setdefault(e["track_id"], set()).add(e["session_id"])
        for tid in scores:
            scores[tid] = round(scores[tid] + 0.15 * math.log1p(len(sessions.get(tid, set()))), 6)
        conn.execute("UPDATE tracks SET trending_score = 0")
        for tid, score in scores.items():
            conn.execute("UPDATE tracks SET trending_score = ? WHERE id = ?", (score, tid))
        conn.execute(
            "INSERT INTO system_settings(key, value, updated_at) VALUES ('trending_last_rebuilt_at', ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            (json.dumps(now_iso()), now_iso()),
        )
        if own:
            conn.commit()
        return {"tracks": len(scores), "events": len(events), "window_days": window_days}
    finally:
        if own:
            conn.close()


# ---------------------------------------------------------------------------
# Recommendation rebuild
# ---------------------------------------------------------------------------
def _catalog_features(conn) -> dict[str, dict]:
    tracks = rows(conn, "SELECT * FROM tracks WHERE status = 'READY'")
    feats: dict[str, dict] = {}
    genre_roots: dict[str, str] = {}
    max_plays = max([int(t.get("play_count") or 0) for t in tracks] + [1])
    max_trend = max([float(t.get("trending_score") or 0.0) for t in tracks] + [1e-9])
    for t in tracks:
        tid = t["id"]
        gid = t["genre_id"]
        if gid not in genre_roots:
            cur, seen = gid, set()
            while cur and cur not in seen:
                seen.add(cur)
                row = one(conn, "SELECT id, parent_id FROM genres WHERE id = ?", (cur,))
                if not row or not row["parent_id"]:
                    break
                cur = row["parent_id"]
            genre_roots[gid] = cur or gid
        performers = {r["performer_id"] for r in rows(conn, "SELECT performer_id FROM track_performers WHERE track_id = ?", (tid,))}
        tags = {r["tag"] for r in rows(conn, "SELECT tag FROM track_tags WHERE track_id = ?", (tid,))}
        genre_completion = scalar(conn, "SELECT AVG(completion) FROM listening_events WHERE track_id = ?", (tid,), 0.0) or 0.0
        feats[tid] = {
            "id": tid,
            "genre_id": gid,
            "root": genre_roots[gid],
            "performers": performers,
            "maqamat": set(pj(t.get("maqamat_json"), [])),
            "place_id": t.get("place_id"),
            "tags": tags,
            "play_count": int(t.get("play_count") or 0),
            "trending": float(t.get("trending_score") or 0.0),
            "created_ts": (parse_iso(t.get("published_at") or t.get("created_at")) or now_utc()).timestamp(),
            "completion": float(genre_completion or 0.0),
            "pop_norm": math.log1p(int(t.get("play_count") or 0)) / math.log1p(max_plays),
            "trend_norm": float(t.get("trending_score") or 0.0) / (max_trend or 1.0),
        }
    return feats


def _explain(source: str, genre_ar: str | None, genre_en: str | None) -> tuple[str, str]:
    if source == "co_listening":
        if genre_ar:
            return (f"لأن مستمعين شاركوك الاستماع إلى {genre_ar}", f"Listeners who share your taste also played {genre_en or genre_ar}")
        return ("لأن مستمعين شاركوك الاستماع إليها", "Listeners with similar taste also played this")
    if source == "content":
        if genre_ar:
            return (f"يشبه ما تستمع إليه من {genre_ar} ويختلف عنه في الأداء", f"Similar to the {genre_en or genre_ar} you have been playing, with a fresh performance")
        return ("محتوى صوتي مشابه لما استمعت إليه مؤخراً", "Similar to what you have recently played")
    return ("رائج هذا الأسبوع بين مستمعي تهبير", "Trending this week on Tahbeer")


def _rank_and_diversify(
    candidates: dict[str, dict],
    feats: dict[str, dict],
    genre_names: dict[str, tuple[str, str]],
    recent_ts: float,
    limit: int = MAX_RECS_PER_USER,
) -> list[dict]:
    now_ts = now_utc().timestamp()
    ranked: list[dict] = []
    for tid, cand in candidates.items():
        f = feats.get(tid)
        if not f:
            continue
        max_source = max(cand["sources"].values()) if cand["sources"] else 0.0
        source_score = sum(cand["sources"].values()) / max(1, len(cand["sources"])) if cand["sources"] else 0.0
        hours_old = max(0.0, (now_ts - f["created_ts"]) / 3600.0)
        recency = math.exp(-hours_old / (24 * 30.0))
        final = 0.55 * min(1.0, source_score) + 0.12 * recency + 0.13 * f["pop_norm"] + 0.10 * f["completion"] + 0.10 * f["trend_norm"]
        main_source = max(cand["sources"], key=lambda k: cand["sources"][k]) if cand["sources"] else "trending"
        gname = genre_names.get(f["genre_id"], ("", ""))
        ex_ar, ex_en = _explain(main_source, gname[0], gname[1])
        ranked.append({"track_id": tid, "score": round(final, 6), "source": main_source, "explanation_ar": ex_ar, "explanation_en": ex_en, "feat": f})
    ranked.sort(key=lambda x: -x["score"])
    genre_counts: dict[str, int] = {}
    place_counts: dict[str, int] = {}
    out: list[dict] = []
    # First pass respects strict diversity caps; second pass relaxes only genre.
    for cap_genre, cap_place in ((3, 2), (5, 3), (99, 4), (999, 999)):
        for item in ranked:
            if len(out) >= limit:
                break
            if any(o["track_id"] == item["track_id"] for o in out):
                continue
            f = item["feat"]
            gcount = genre_counts.get(f["genre_id"], 0)
            pkey = f["place_id"] or "_unknown"
            pcount = place_counts.get(pkey, 0)
            if gcount >= cap_genre or pcount >= cap_place:
                continue
            out.append(item)
            genre_counts[f["genre_id"]] = gcount + 1
            place_counts[pkey] = pcount + 1
        if len(out) >= limit:
            break
    return out


def rebuild_recommendations(trigger: str = "scheduled") -> dict:
    """Rebuild cached recommendations for every registered account and the
    anonymous trending profile. Expire after ~6 hours."""
    started = now_iso()
    conn = connect()
    run_id = None
    try:
        conn.execute("BEGIN IMMEDIATE")
        cur = conn.execute("INSERT INTO recommendation_runs(started_at, status, detail) VALUES (?, 'RUNNING', ?)", (started, trigger[:120]))
        run_id = cur.lastrowid
        conn.execute("COMMIT")
    except Exception:
        conn.close()
        raise
    try:
        sources = _sources(conn)
        try:
            ttl_hours = max(1, min(24, int(get_setting("recs_ttl_hours", REC_TTL_HOURS, conn) or REC_TTL_HOURS)))
        except (TypeError, ValueError):
            ttl_hours = REC_TTL_HOURS
        feats = _catalog_features(conn)
        genre_names: dict[str, tuple[str, str]] = {}
        for g in rows(conn, "SELECT id, name_ar, name_en FROM genres"):
            genre_names[g["id"]] = (g["name_ar"], g.get("name_en") or g["name_ar"])
        recent_cutoff = now_utc() - timedelta(days=14)
        now_ts = now_utc().timestamp()
        users = rows(conn, "SELECT id FROM users")
        all_recs: list[tuple] = []
        source_counts: dict[str, int] = {"co_listening": 0, "content": 0, "trending": 0}
        expires = iso(now_utc() + timedelta(hours=ttl_hours))
        now = now_iso()
        production_weights = {}  # user -> normalized affinity map

        # Trending profile (used for anonymous and users without history).
        trending_candidates: dict[str, dict] = {}
        for tid, f in feats.items():
            srcs = {}
            if sources["trending"]:
                srcs["trending"] = f["trend_norm"] + 0.15 * f["pop_norm"]
            if sources["content"]:
                srcs["content"] = 0.25 * f["pop_norm"]
            if sources["co_listening"]:
                srcs["co_listening"] = 0.2 * f["pop_norm"]
            if srcs:
                trending_candidates[tid] = {"sources": srcs}
        if not any(sources.values()):
            trending_candidates = {}
        anon = _rank_and_diversify(trending_candidates, feats, genre_names, 0.0, MAX_RECS_PER_USER)
        for pos, item in enumerate(anon):
            all_recs.append(("anon", item["track_id"], item["score"], item["source"], item["explanation_ar"], item["explanation_en"], pos, expires, now))
            source_counts[item["source"]] = source_counts.get(item["source"], 0) + 1
        anon_track_ids = {i["track_id"] for i in anon}

        # Listening history (last 45 days) for registered users.
        hist_cutoff = iso(now_utc() - timedelta(days=45))
        recent_cutoff_iso = iso(recent_cutoff)
        history = rows(
            conn,
            "SELECT user_id, track_id, SUM(MAX(delta_seconds, 0)) AS secs, SUM(CASE WHEN counted_play > 0 THEN 1 ELSE 0 END) AS plays, MAX(created_at) AS last_at "
            "FROM listening_events WHERE user_id IS NOT NULL AND created_at >= ? GROUP BY user_id, track_id",
            (hist_cutoff,),
        )
        by_user: dict[str, list[dict]] = {}
        for h in history:
            by_user.setdefault(h["user_id"], []).append(h)
        recent_rows = rows(conn, "SELECT DISTINCT user_id, track_id FROM listening_events WHERE user_id IS NOT NULL AND created_at >= ?", (recent_cutoff_iso,))
        recent_by_user: dict[str, set[str]] = {}
        for r in recent_rows:
            recent_by_user.setdefault(r["user_id"], set()).add(r["track_id"])

        # Co-listening: for each user, tracks heard by others who played the user's tracks.
        co_map: dict[str, dict[str, float]] = {}
        if sources["co_listening"]:
            track_users: dict[str, set[str]] = {}
            for uid, items in by_user.items():
                for it in items:
                    track_users.setdefault(it["track_id"], set()).add(uid)
            for uid, items in by_user.items():
                seeds = sorted(items, key=lambda x: -(float(x["secs"] or 0) + 20 * float(x["plays"] or 0)))[:5]
                seed_ids = {s["track_id"] for s in seeds}
                others: set[str] = set()
                for sid in seed_ids:
                    others |= track_users.get(sid, set())
                others.discard(uid)
                if not others:
                    continue
                counts: dict[str, float] = {}
                for oid in others:
                    for oit in by_user.get(oid, []):
                        tid = oit["track_id"]
                        if tid in seed_ids or tid not in feats:
                            continue
                        counts[tid] = counts.get(tid, 0.0) + 1.0
                if counts:
                    mx = max(counts.values())
                    co_map[uid] = {tid: v / mx for tid, v in counts.items()}

        for u in users:
            uid = u["id"]
            items = by_user.get(uid, [])
            recent_block = recent_by_user.get(uid, set())
            candidates: dict[str, dict] = {}
            if not items:
                # No history: reuse the anonymous trending profile.
                for tid in anon_track_ids:
                    if tid in feats:
                        srcs = {}
                        if sources["trending"]:
                            srcs["trending"] = feats[tid]["trend_norm"] + 0.1
                        if sources["content"]:
                            srcs["content"] = 0.2
                        candidates[tid] = {"sources": srcs}
            else:
                # Build profile affinities.
                genre_aff: dict[str, float] = {}
                root_aff: dict[str, float] = {}
                perf_aff: dict[str, float] = {}
                maq_aff: dict[str, float] = {}
                total_sec = sum(max(1.0, float(it["secs"] or 0)) for it in items) or 1.0
                for it in items:
                    f = feats.get(it["track_id"])
                    if not f:
                        continue
                    w = (max(1.0, float(it["secs"] or 0)) / total_sec) + 0.25 * float(it["plays"] or 0)
                    age_days = max(0.0, (now_ts - (parse_iso(it["last_at"]) or now_utc()).timestamp()) / 86400.0)
                    w *= 0.5 ** (age_days / 14.0)
                    genre_aff[f["genre_id"]] = genre_aff.get(f["genre_id"], 0.0) + w
                    root_aff[f["root"]] = root_aff.get(f["root"], 0.0) + w
                    for p in f["performers"]:
                        perf_aff[p] = perf_aff.get(p, 0.0) + w
                    for m in f["maqamat"]:
                        maq_aff[m] = maq_aff.get(m, 0.0) + w
                def norm(d):
                    mx = max(d.values()) if d else 1.0
                    return {k: v / (mx or 1.0) for k, v in d.items()}
                genre_aff, root_aff, perf_aff, maq_aff = norm(genre_aff), norm(root_aff), norm(perf_aff), norm(maq_aff)
                co = co_map.get(uid, {})
                # Candidate pool: affinity-related + co-listening + top trending/popular.
                pool_ids = set(co.keys())
                for tid, f in feats.items():
                    if f["genre_id"] in genre_aff or f["root"] in root_aff or (f["performers"] & set(perf_aff.keys())):
                        pool_ids.add(tid)
                top_trend = sorted(feats.values(), key=lambda f: -(f["trending"] + f["pop_norm"]))[:80]
                pool_ids.update(f["id"] for f in top_trend)
                for tid in pool_ids:
                    if tid in recent_block:
                        continue
                    f = feats.get(tid)
                    if not f:
                        continue
                    srcs: dict[str, float] = {}
                    if sources["co_listening"] and tid in co:
                        srcs["co_listening"] = co[tid]
                    if sources["content"]:
                        cs = 0.0
                        if f["genre_id"] in genre_aff:
                            cs += 0.45 * genre_aff[f["genre_id"]]
                        elif f["root"] in root_aff:
                            cs += 0.18 * root_aff[f["root"]]
                        pshared = f["performers"] & set(perf_aff.keys())
                        if pshared:
                            cs += 0.28 * max(perf_aff[p] for p in pshared)
                        mshared = f["maqamat"] & set(maq_aff.keys())
                        if mshared:
                            cs += 0.10 * max(maq_aff[m] for m in mshared)
                        if cs > 0.05:
                            srcs["content"] = min(1.0, cs)
                    if sources["trending"] and f["trend_norm"] > 0.02:
                        srcs["trending"] = f["trend_norm"]
                    if srcs:
                        candidates[tid] = {"sources": srcs}
            ranked = _rank_and_diversify(candidates, feats, genre_names, now_ts, MAX_RECS_PER_USER)
            # Fill gaps with anonymous trending picks (excluding recent plays).
            if len(ranked) < min(8, len(anon_track_ids)):
                have = {r["track_id"] for r in ranked}
                for a in anon:
                    if len(ranked) >= min(10, MAX_RECS_PER_USER):
                        break
                    if a["track_id"] in have or a["track_id"] in recent_block:
                        continue
                    ranked.append(a)
                    have.add(a["track_id"])
            for pos, item in enumerate(ranked):
                all_recs.append((uid, item["track_id"], item["score"], item["source"], item["explanation_ar"], item["explanation_en"], pos, expires, now))
                source_counts[item["source"]] = source_counts.get(item["source"], 0) + 1

        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM recommendations")
        conn.executemany(
            "INSERT OR REPLACE INTO recommendations(user_key, track_id, score, source, explanation_ar, explanation_en, position, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            all_recs,
        )
        conn.execute("UPDATE recommendation_runs SET finished_at = ?, status = 'DONE', users_count = ?, items_count = ?, detail = ? WHERE id = ?",
                     (now_iso(), len(users), len(all_recs), j({"trigger": trigger, "sources": sources, "source_counts": source_counts}), run_id))
        conn.execute("COMMIT")
        return {"run_id": run_id, "users": len(users), "items": len(all_recs), "source_counts": source_counts}
    except Exception as exc:
        try:
            conn.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        try:
            conn.execute("UPDATE recommendation_runs SET finished_at = ?, status = 'FAILED', detail = ? WHERE id = ?", (now_iso(), str(exc)[:500], run_id))
        except Exception:
            pass
        raise
    finally:
        conn.close()


def live_fallback(conn, user: dict | None, limit: int, exclude: set[str] | None = None) -> list[dict]:
    """Cheap fallback when recommendations are stale/unavailable: trending
    READY tracks, excluding explicit ids and the user's recent plays."""
    exclude = exclude or set()
    now = now_iso()
    recent: set[str] = set()
    if user:
        cutoff = iso(now_utc() - timedelta(days=14))
        recent = {r["track_id"] for r in rows(conn, "SELECT DISTINCT track_id FROM listening_events WHERE user_id = ? AND created_at >= ?", (user["id"], cutoff))}
    exclude = exclude | recent
    items = rows(
        conn,
        "SELECT id, trending_score, play_count FROM tracks WHERE status = 'READY' ORDER BY trending_score DESC, play_count DESC, published_at DESC LIMIT ?",
        (limit + len(exclude) + 20,),
    )
    out: list[dict] = []
    for it in items:
        if it["id"] in exclude:
            continue
        out.append({
            "track_id": it["id"],
            "score": round(float(it["trending_score"] or 0) + math.log1p(it["play_count"] or 0) * 0.1, 4),
            "source": "trending",
            "explanation_ar": "رائج هذا الأسبوع بين مستمعي تهبير",
            "explanation_en": "Trending this week on Tahbeer",
        })
        if len(out) >= limit:
            break
    return out


def get_recommendations(conn, user: dict | None, limit: int = 10, exclude: set[str] | None = None) -> tuple[list[dict], bool]:
    """Return (items, needs_rebuild)."""
    exclude = exclude or set()
    user_key = user["id"] if user else "anon"
    now = now_iso()
    recs = rows(conn, "SELECT * FROM recommendations WHERE user_key = ? AND expires_at > ? ORDER BY position LIMIT ?", (user_key, now, limit + len(exclude)))
    needs_rebuild = False
    if not recs:
        needs_rebuild = True
        recs = live_fallback(conn, user, limit + len(exclude), exclude=exclude)
    filtered: list[dict] = []
    for r in recs:
        if r["track_id"] in exclude:
            continue
        filtered.append(r)
        if len(filtered) >= limit:
            break
    if not filtered:
        filtered = live_fallback(conn, user, limit, exclude=exclude)
    # Only READY tracks may ever be recommended.
    out: list[dict] = []
    for r in filtered:
        ready = one(conn, "SELECT id FROM tracks WHERE id = ? AND status = 'READY'", (r["track_id"],))
        if ready:
            out.append(r)
    return out, needs_rebuild
