import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowLeft, BadgeCheck, Mic2, Search, UserRound, Users, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { get, type Track } from "../lib/api";
import { compactNum, num, countPhrase, arCount } from "../lib/format";
import { Avatar, Badge, Button, EmptyState, PageLoader, SectionHeader, Skeleton, cn } from "../components/ui";
import { TrackCard } from "../components/tracks";

const ARABIC_LETTERS = ["ا", "ب", "ت", "ث", "ج", "ح", "خ", "د", "ذ", "ر", "ز", "س", "ش", "ص", "ض", "ط", "ظ", "ع", "غ", "ف", "ق", "ك", "ل", "م", "ن", "ه", "و", "ي"];

export function PerformersPage() {
  const { t, l, locale, to } = useI18n();
  const [q, setQ] = useState("");
  const [qDebounced, setQDebounced] = useState("");
  const [letter, setLetter] = useState("");
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const timerRef = useRef<number | null>(null);
  useEffect(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setQDebounced(q.trim()), 280);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [q]);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (qDebounced) qs.set("q", qDebounced);
      if (letter) qs.set("letter", letter);
      const d = await get(`/api/performers${qs.toString() ? `?${qs}` : ""}`);
      setData(d);
    } catch {
      setData({ items: [], letters: [], total: 0 });
    } finally {
      setLoading(false);
    }
  }, [qDebounced, letter]);
  useEffect(() => {
    load();
  }, [load]);
  const lettersMap = new Map<string, number>((data?.letters || []).map((x: any) => [x.letter, x.count]));
  return (
    <div className="container-page py-8">
      <div className="relative mb-7 overflow-hidden rounded-[2rem] border border-line/70 bg-surface/75 p-6 sm:p-8">
        <div className="pattern-stars pointer-events-none absolute inset-0 opacity-30" />
        <div className="relative">
          <div className="kicker"><Users size={14} /> {l("دليل المؤدين", "Performer directory")}</div>
          <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{l("أصوات المكتبة", "The voices of the library")}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-7 text-muted">{l("تعرّف على القراء والمنشدين والحُداة والمؤذنين والداعين والمحدثين، واستكشف تسجيلاتهم ومقاماتهم.", "Meet the reciters, nasheed artists, hidaa chanters, muezzins, supplicants and hadith reciters, and explore their recordings.")}</p>
          <div className="relative mt-5 max-w-xl">
            <Search size={18} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-gold" />
            <input value={q} onChange={(e) => setQ(e.target.value)} className="input h-12 rounded-2xl ps-11 pe-10 text-sm" placeholder={l("ابحث بالاسم أو الدور أو النبذة…", "Search by name, role or bio…")} aria-label={t("search")} />
            {q && <button type="button" onClick={() => setQ("")} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted hover:bg-surface2"><X size={16} /></button>}
          </div>
        </div>
      </div>

      {/* Arabic alphabet index */}
      <div className="mb-6 rounded-3xl border border-line/70 bg-surface/70 p-3">
        <div className="no-scrollbar flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => setLetter("")} className={cn("rounded-full px-3 py-1.5 text-xs font-bold transition", !letter ? "bg-brand text-white dark:text-[#041817]" : "bg-surface2 text-muted hover:text-ink")}>
            {l("الكل", "All")}
          </button>
          {ARABIC_LETTERS.map((ch) => {
            const count = lettersMap.get(ch) || 0;
            const active = letter === ch;
            return (
              <button key={ch} type="button" disabled={!count} onClick={() => setLetter(active ? "" : ch)} title={count ? countPhrase(count, locale, "performer") : l("لا يوجد مؤدون", "No performers")} className={cn("relative grid h-9 w-9 place-items-center rounded-xl font-display text-base font-bold transition", active ? "bg-gold text-white shadow-soft dark:text-[#1d1608]" : count ? "bg-surface text-ink hover:bg-surface2" : "cursor-not-allowed text-line")}>
                {ch}
                {count > 0 && !active && <span className="absolute -end-0.5 -top-0.5 h-2 w-2 rounded-full bg-gold" />}
              </button>
            );
          })}
        </div>
      </div>

      {loading && !data ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-56" />)}
        </div>
      ) : !data?.items?.length ? (
        <EmptyState
          icon={<UserRound size={26} />}
          title={l("لا يوجد مؤدون مطابقون", "No performers match")}
          description={l("جرّب اسماً آخر أو اختر حرفاً مختلفاً من الفهرس.", "Try another name or pick a different letter from the index.")}
          action={<Button variant="secondary" onClick={() => { setQ(""); setLetter(""); }}>{l("إعادة ضبط البحث", "Reset search")}</Button>}
        />
      ) : (
        <>
          <div className="mb-4 text-sm text-muted"><span className="font-bold text-ink">{countPhrase(data.total, locale, "performer")}</span> {loading && <span className="ms-2 inline-block h-3 w-3 animate-spin rounded-full border-2 border-brand border-t-transparent align-middle" />}</div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {data.items.map((p: any, i: number) => (
              <motion.div key={p.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: Math.min(0.04 * i, 0.3) }}>
                <Link to={to(`/performers/${p.id}`)} className="panel card-lift group flex h-full flex-col items-center p-5 text-center">
                  <div className="relative">
                    <div className="absolute -inset-2 rounded-[1.6rem] bg-gradient-to-br from-gold/25 via-brand/15 to-transparent blur-lg" />
                    <Avatar name={p.name_ar} photoUrl={p.photo_url} size={96} className="relative rounded-[1.5rem] ring-2 ring-gold/35" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-bold leading-7 transition group-hover:text-brand">{locale === "ar" ? p.name_ar : p.name_en || p.name_ar}</h3>
                  <div className="mt-1 text-xs font-semibold text-gold">{locale === "ar" ? p.role_label_ar : p.role_label_en || p.role_label_ar}</div>
                  <p className="mt-2 line-clamp-3 text-xs leading-6 text-muted">{locale === "ar" ? p.bio_ar : p.bio_en || p.bio_ar}</p>
                  <div className="mt-auto pt-4">
                    <Badge tone="brand"><Mic2 size={11} /> {countPhrase(p.track_count, locale, "recording")}</Badge>
                  </div>
                </Link>
              </motion.div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function PerformerPage() {
  const { id } = useParams();
  const { t, l, locale, to } = useI18n();
  const nav = useNavigate();
  const [data, setData] = useState<any | null>(null);
  const [surahs, setSurahs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    get("/api/surahs").then((d) => setSurahs(d.surahs || [])).catch(() => undefined);
  }, []);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setNotFound(false);
    get(`/api/performers/${encodeURIComponent(id || "")}`)
      .then((d) => alive && setData(d))
      .catch((e) => {
        if (!alive) return;
        if (e?.status === 404) setNotFound(true);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [id]);
  if (loading) return <PageLoader />;
  if (notFound || !data) {
    return (
      <div className="container-page py-16">
        <EmptyState icon={<UserRound size={28} />} title={l("المؤدي غير موجود", "Performer not found")} description={l("قد يكون الرابط غير صحيح أو لا توجد تسجيلات منشورة لهذا المؤدي.", "The link may be invalid or this performer has no published recordings yet.")} action={<Link to={to("/performers")} className="btn-primary">{l("دليل المؤدين", "Performer directory")}</Link>} />
      </div>
    );
  }
  const p = data.performer;
  const items: Track[] = data.top_recordings || [];
  const totalPlays = items.reduce((s, x) => s + (x.play_count || 0), 0);
  const bf = data.browse_filters || {};
  return (
    <div className="container-page space-y-8 py-6 sm:py-8">
      <button onClick={() => nav(-1)} className="btn-ghost btn-sm -ms-2"><ArrowLeft size={16} /> {t("back")}</button>
      <section className="relative overflow-hidden rounded-[2rem] border border-line/70 bg-surface/85 p-6 shadow-soft sm:p-8">
        <div className="pattern-arch pointer-events-none absolute inset-0 opacity-60" />
        <div className="absolute -end-24 -top-24 h-72 w-72 rounded-full bg-gold/15 blur-3xl" />
        <div className="relative flex flex-col items-center gap-6 text-center sm:flex-row sm:items-start sm:text-start">
          <div className="relative shrink-0">
            <div className="absolute -inset-3 rounded-[2rem] bg-gradient-to-br from-gold/30 via-brand/20 to-transparent blur-xl" />
            <Avatar name={p.name_ar} photoUrl={p.photo_url} size={148} className="relative rounded-[2rem] ring-2 ring-gold/40" />
          </div>
          <div className="min-w-0 flex-1">
            <Badge tone="gold"><BadgeCheck size={12} /> {locale === "ar" ? p.role_label_ar : p.role_label_en || p.role_label_ar}</Badge>
            <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{locale === "ar" ? p.name_ar : p.name_en || p.name_ar}</h1>
            {locale === "en" && p.name_ar !== p.name_en && <div className="mt-1 font-display text-xl text-muted">{p.name_ar}</div>}
            <p className="mt-4 max-w-3xl text-[15px] leading-8 text-ink/80">{locale === "ar" ? p.bio_ar : p.bio_en || p.bio_ar}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2 sm:justify-start">
              <span className="chip"><Mic2 size={13} className="text-gold" /> {l(`${arCount(p.track_count, "recording")} في المكتبة`, `${countPhrase(p.track_count, "en", "recording")} in the library`)}</span>
              <span className="chip">{compactNum(totalPlays, locale)}+ {l("استماع لأبرز التسجيلات", "plays on top recordings")}</span>
              <Link to={to(`/browse?performer=${p.id}`)} className="btn-primary btn-sm">{l("كل تسجيلات المؤدي", "All recordings by performer")}</Link>
            </div>
            {(bf.maqamat?.length > 0 || bf.genres?.length > 0 || bf.surahs?.length > 0) && (
              <div className="mt-4 flex flex-wrap justify-center gap-1.5 sm:justify-start">
                {(bf.maqamat || []).map((m: string) => (
                  <Link key={`m-${m}`} to={to(`/browse?performer=${p.id}&maqam=${encodeURIComponent(m)}`)} className="rounded-full border border-gold/30 bg-gold/10 px-2.5 py-1 text-[11px] font-semibold text-gold">{l("مقام", "Maqam")} {m}</Link>
                ))}
                {(bf.surahs || []).map((n: number) => {
                  const sn = surahs.find((s: any) => Number(s.number) === Number(n));
                  const name = sn ? (locale === "ar" ? sn.name_ar : sn.name_en || sn.name_ar) : "";
                  return name ? (
                    <Link key={`s-${n}`} to={to(`/browse?performer=${p.id}&surah=${n}`)} className="rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] text-muted transition hover:border-gold/50 hover:text-gold">{l("سورة", "Surah")} {name}</Link>
                  ) : null;
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      <section>
        <SectionHeader icon={<Mic2 size={22} />} title={l("أبرز التسجيلات", "Top recordings")} subtitle={l("الأكثر استماعاً لهذا المؤدي في المكتبة المنشورة.", "The most-played recordings by this performer in the published catalog.")} action={<Link to={to(`/browse?performer=${p.id}`)} className="btn-secondary btn-sm">{t("see_all")}</Link>} />
        {items.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((tr, i) => (
              <TrackCard key={tr.id} track={tr} queue={items} index={i} />
            ))}
          </div>
        ) : (
          <EmptyState title={t("empty_here")} />
        )}
      </section>

      {(data.suggestions || []).length > 0 && (
        <section>
          <SectionHeader icon={<Users size={22} />} title={l("مؤدون مقترحون", "Suggested performers")} subtitle={l("مؤدون يشاركون هذا المؤدي التصنيفات أو المقامات.", "Performers who share genres or maqamat with this artist.")} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.suggestions.map((sp: any) => (
              <Link key={sp.id} to={to(`/performers/${sp.id}`)} className="panel card-lift flex items-center gap-4 p-4">
                <Avatar name={sp.name_ar} photoUrl={sp.photo_url} size={64} />
                <div className="min-w-0">
                  <div className="line-clamp-1 font-display text-lg font-bold">{locale === "ar" ? sp.name_ar : sp.name_en || sp.name_ar}</div>
                  <div className="text-xs text-gold">{locale === "ar" ? sp.role_label_ar : sp.role_label_en}</div>
                  <div className="mt-1 text-xs text-muted">{countPhrase(sp.track_count, locale, "recording")}</div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
