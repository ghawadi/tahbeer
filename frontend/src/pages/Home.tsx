import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Compass,
  Flame,
  Heart,
  MapPin,
  Mic2,
  Play,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  UserRound,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { get, type Track } from "../lib/api";
import { compactNum, countPhrase, hijriToday, num } from "../lib/format";
import { Avatar, Button, Cover, EmptyState, SectionHeader, Skeleton, cn } from "../components/ui";
import { TrackCard as TrackCardComponent, TrackRow } from "../components/tracks";

function HeroVisual({ tracks, loading }: { tracks: Track[]; loading: boolean }) {
  const reduce = useReducedMotion();
  const covers = tracks.slice(0, 3);
  return (
    <div className="relative mx-auto flex h-[330px] w-full max-w-[420px] items-center justify-center sm:h-[380px]">
      <div className="absolute h-64 w-64 rounded-full bg-gold/20 blur-3xl" />
      <div className="absolute inset-6 rounded-[2.5rem] border border-gold/25 pattern-stars opacity-80" />
      {loading ? (
        <Skeleton className="relative z-10 h-56 w-56 rounded-[2rem]" />
      ) : covers.length === 0 ? (
        <div className="relative z-10 flex h-56 w-56 flex-col items-center justify-center gap-2 rounded-[2rem] border border-gold/30 bg-surface text-center text-sm text-muted">
          <Sparkles className="text-gold" />
          {`تحبير`}
        </div>
      ) : (
        <>
          {covers[2] && (
            <motion.div initial={{ opacity: 0, rotate: -10, x: -60 }} animate={{ opacity: 1, rotate: -9, x: 0 }} transition={{ duration: 0.6, delay: 0.1 }} className="absolute start-0 top-12 w-40 opacity-80 sm:w-44">
              <Cover track={covers[2]} rounded="rounded-3xl" iconSize={18} className="shadow-lift" />
            </motion.div>
          )}
          {covers[1] && (
            <motion.div initial={{ opacity: 0, rotate: 10, x: 60 }} animate={{ opacity: 1, rotate: 8, x: 0 }} transition={{ duration: 0.6, delay: 0.18 }} className="absolute end-0 top-16 w-40 opacity-85 sm:w-44">
              <Cover track={covers[1]} rounded="rounded-3xl" iconSize={18} className="shadow-lift" />
            </motion.div>
          )}
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.94 }}
            animate={{ opacity: 1, y: reduce ? 0 : [0, -8, 0], scale: 1 }}
            transition={{ opacity: { duration: 0.5 }, scale: { duration: 0.5 }, y: reduce ? { duration: 0.3 } : { duration: 5.5, repeat: Infinity, ease: "easeInOut" } }}
            className="relative z-10 w-52 sm:w-60"
          >
            <Cover track={covers[0]} rounded="rounded-[2rem]" iconSize={26} className="shadow-[0_35px_70px_-25px_rgba(0,0,0,0.65)] ring-2 ring-gold/50" />
            <div className="absolute -bottom-5 inset-x-3 rounded-2xl border border-gold/30 bg-surface/95 px-3.5 py-2.5 shadow-lift backdrop-blur">
              <div className="line-clamp-1 text-xs font-bold text-ink">{covers[0].title}</div>
              <div className="mt-0.5 line-clamp-1 text-[10px] text-muted">{(covers[0].performers || []).map((p) => p.name_ar).join("، ")}</div>
            </div>
          </motion.div>
        </>
      )}
    </div>
  );
}

function RowSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="panel overflow-hidden">
          <Skeleton className="aspect-square rounded-none" />
          <div className="space-y-2 p-4">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-3.5 w-1/2" />
            <Skeleton className="h-8 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function HomePage() {
  const { t, l, locale, to } = useI18n();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const d = await get("/api/home");
      setData(d);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load, tick]);

  // Fresh deployments process the demo catalog in the background; poll until it is ready.
  useEffect(() => {
    if (!data || data.counts?.tracks > 0) return;
    const timer = window.setTimeout(() => setTick((x) => x + 1), 4500);
    return () => window.clearTimeout(timer);
  }, [data]);

  const heroTracks = useMemo(() => (data ? [...(data.trending || []), ...(data.latest || [])].filter((v, i, a) => a.findIndex((x) => x.id === v.id) === i).slice(0, 3) : []), [data]);
  const loadingRows = loading && !data;

  return (
    <div className="container-page space-y-16 pb-8 pt-6 sm:space-y-20 sm:pt-8">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-[2rem] border border-line/70 bg-surface/80 shadow-soft sm:rounded-[2.5rem]">
        <div className="pattern-arch pointer-events-none absolute inset-0 opacity-80" />
        <div className="absolute -end-24 -top-24 h-80 w-80 rounded-full bg-brand/15 blur-3xl" />
        <div className="relative grid gap-6 px-5 py-9 sm:px-9 sm:py-12 lg:grid-cols-[1.08fr_0.92fr] lg:items-center lg:px-12 lg:py-14">
          <div>
            <div className="kicker">
              <span className="h-px w-8 bg-gold" />
              {hijriToday(locale)}
              <span className="hidden text-muted/70 sm:inline">•</span>
              <span className="hidden normal-case tracking-normal text-muted sm:inline">{l("مكتبة صوتية إسلامية منسّقة", "A curated Islamic vocal library")}</span>
            </div>
            <h1 className="mt-4 font-display text-[34px] font-bold leading-[1.35] text-ink sm:text-[44px] lg:text-[50px]">
              {l("صوتٌ يُروى بإسناد،", "Voice, narrated with provenance,")}
              <br />
              <span className="relative inline-block text-brand">
                {l("ومكتبةٌ تُنتقى بعناية.", "a library curated with care.")}
                <svg className="absolute -bottom-2 start-0 h-3 w-full text-gold/70" viewBox="0 0 220 12" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M2 9 C 40 2, 80 2, 110 6 S 180 11, 218 4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-[15px] leading-8 text-muted sm:text-base">
              {l("تلاوات قرآنية، أناشيد وحداء، أذان وأدعية وأحاديث — ينتقيها ويحرّرها قُرّاء متخصصون، وتُقدَّم ببيانات مضمّنة مضبوطة وكلمات متزامنة وإثبات أصالة موقَّع يرافق كل تنزيل.", "Quran recitations, nasheeds and hidaa, adhan, supplications and hadith — curated and reviewed by specialist readers, with precise embedded metadata, synchronized lyrics, and a signed proof of authenticity that travels with every download.")}
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link to={to("/browse")} className="btn-gold h-12 px-6 text-[15px]">
                <Compass size={18} /> {l("استكشف المكتبة", "Explore the library")}
              </Link>
              <Link to={to("/mushaf")} className="btn-secondary h-12 px-6 text-[15px]">
                <BookOpen size={18} /> {l("المصحف التفاعلي", "Interactive Mushaf")}
              </Link>
              <Link to={to("/verify")} className="btn-ghost h-12 px-5 text-sm">
                <ShieldCheck size={17} /> {l("تحقّق من ملف", "Verify a file")}
              </Link>
            </div>
            <dl className="mt-9 grid max-w-lg grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                [data?.counts?.tracks ?? 0, l("تسجيلات منشورة", "published recordings"), Mic2],
                [data?.counts?.performers ?? 0, l("مؤدّون", "performers"), UserRound],
                [data?.counts?.places ?? 0, l("أماكن تسجيل", "recording places"), MapPin],
                [data?.counts?.surahs ?? 0, l("سور مفهرسة", "indexed surahs"), BookOpen],
              ].map(([value, label, Icon]: any) => (
                <div key={label} className="rounded-2xl border border-line/70 bg-bg/45 px-3 py-3 backdrop-blur">
                  <div className="flex items-center gap-1.5 text-gold">
                    <Icon size={14} />
                    <span className="font-display text-2xl font-bold text-ink">{num(value, locale)}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] leading-5 text-muted">{label}</div>
                </div>
              ))}
            </dl>
          </div>
          <HeroVisual tracks={heroTracks} loading={loading} />
        </div>
      </section>

      {error && !data && (
        <EmptyState
          icon={<Flame size={26} />}
          title={t("error_generic")}
          action={<Button onClick={() => setTick((x) => x + 1)}>{t("retry")}</Button>}
        />
      )}

      {/* Seasonal Hijri sections */}
      {data?.seasonal_sections?.map((sec: any) => (
        <section key={sec.id}>
          <div className="panel relative overflow-hidden p-5 sm:p-8">
            <div className="pattern-stars pointer-events-none absolute inset-0 opacity-50" />
            <div className="absolute -start-20 -top-24 h-64 w-64 rounded-full bg-gold/20 blur-3xl" />
            <div className="relative mb-6 flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="kicker">
                  <Sparkles size={14} /> {l("الموسم الهجري", "Hijri season")}
                </div>
                <h2 className="mt-2 font-display text-3xl font-bold">{locale === "ar" ? sec.name_ar : sec.name_en}</h2>
                <p className="mt-2 max-w-2xl text-sm leading-7 text-muted">{locale === "ar" ? sec.description_ar : sec.description_en}</p>
              </div>
              <span className="rounded-full border border-gold/30 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold">{hijriToday(locale)}</span>
            </div>
            {sec.items.length ? (
              <div className="relative grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {sec.items.map((tr: Track, i: number) => (
                  <TrackCardComponent key={tr.id} track={tr} queue={sec.items} index={i} />
                ))}
              </div>
            ) : (
              <EmptyState title={t("empty_here")} description={l("لم تُضف تسجيلات لهذا الموسم بعد.", "No recordings have been added to this season yet.")} />
            )}
          </div>
        </section>
      ))}

      {/* Recommended for you */}
      {data?.recommended && (
        <section>
          <SectionHeader
            icon={<Sparkles size={22} />}
            title={t("for_you")}
            subtitle={
              data.recommended.has_real_recs
                ? l("مختارات تستند إلى ما استمعت إليه، مع أسباب واضحة لكل اقتراح.", "Picks shaped by what you have been listening to, with a clear reason for every suggestion.")
                : l("نبني ذوقك الصوتي تدريجياً؛ إليك الأكثر رواجاً الآن حتى نتعرف على تفضيلاتك.", "We are still learning your listening taste; here is what is trending while we get to know your preferences.")
            }
            action={
              <Link to={to("/browse?sort=trending")} className="btn-ghost btn-sm">
                {t("see_all")} <ArrowLeft size={15} className="rtl:inline hidden" />
              </Link>
            }
          />
          {data.recommended.items?.length ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {data.recommended.items.map((tr: Track, i: number) => (
                <TrackCardComponent key={tr.id} track={tr} queue={data.recommended.items} index={i} />
              ))}
            </div>
          ) : (
            <EmptyState title={l("لا توجد اقتراحات بعد", "No suggestions yet")} description={l("شغّل بعض التسجيلات وسنقترح عليك ما يشبهها.", "Play a few recordings and we will suggest similar ones.")} />
          )}
        </section>
      )}

      {/* Latest releases */}
      <section>
        <SectionHeader
          icon={<Sparkles size={22} />}
          title={t("latest")}
          subtitle={l("أحدث ما أضافه فريق المراجعة إلى المكتبة، بترتيب تاريخ النشر.", "The newest recordings approved by our review team.")}
          action={
            <Link to={to("/browse?sort=upload_date&order=desc")} className="btn-ghost btn-sm">
              {t("see_all")} <ArrowLeft size={15} />
            </Link>
          }
        />
        {loadingRows ? (
          <RowSkeleton />
        ) : data?.latest?.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {data.latest.map((tr: Track, i: number) => (
              <TrackCardComponent key={tr.id} track={tr} queue={data.latest} index={i} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Sparkles size={26} />}
            title={l("المكتبة قيد التجهيز", "The library is being prepared")}
            description={l("يجري فريق المراجعة اعتماد الدفعة الأولى من التسجيلات. ستظهر هنا تلقائياً خلال لحظات.", "Our review team is finalizing the first batch of recordings. They will appear here automatically in a few moments.")}
            action={<span className="inline-flex items-center gap-2 text-sm text-muted"><span className="h-2 w-2 animate-pulse rounded-full bg-gold" /> {l("تحديث تلقائي", "Auto-refreshing")}</span>}
          />
        )}
      </section>

      {/* Trending + top performers side by side */}
      <section className="grid gap-6 lg:grid-cols-[1.35fr_0.65fr]">
        <div>
          <SectionHeader
            icon={<TrendingUp size={22} />}
            title={t("trending")}
            subtitle={l("أعلى الدرجات وفق استماع آخر ١٤ يوماً مع تلاشٍ تدريجي.", "Top scores from the last 14 days of listening, with gradual decay.")}
            action={
              <Link to={to("/browse?sort=play_count&order=desc")} className="btn-ghost btn-sm">
                {t("see_all")} <ArrowLeft size={15} />
              </Link>
            }
          />
          {loadingRows ? (
            <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[74px]" />)}</div>
          ) : data?.trending?.length ? (
            <div className="space-y-2">
              {data.trending.slice(0, 6).map((tr: Track, i: number) => (
                <div key={tr.id} className="flex items-center gap-2">
                  <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-xl font-display text-sm font-bold", i === 0 ? "bg-gold text-white dark:text-[#1d1608]" : i < 3 ? "bg-brand/15 text-brand" : "bg-surface2 text-muted")}>{num(i + 1, locale)}</span>
                  <div className="min-w-0 flex-1">
                    <TrackRow track={tr} queue={data.trending} index={i} showActions={false} right={<span className="hidden shrink-0 items-center gap-1 rounded-full bg-gold/10 px-2.5 py-1 text-[11px] font-bold text-gold sm:inline-flex"><Flame size={12} /> {compactNum(tr.play_count, locale)}</span>} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title={t("empty_here")} description={l("ستظهر التسجيلات الرائجة بعد بدء الاستماع.", "Trending recordings will appear once listening begins.")} />
          )}
        </div>
        <div>
          <SectionHeader icon={<UserRound size={22} />} title={t("top_performers")} action={<Link to={to("/performers")} className="btn-ghost btn-sm">{t("see_all")} <ArrowLeft size={15} /></Link>} />
          {loadingRows ? (
            <div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[68px]" />)}</div>
          ) : data?.top_performers?.length ? (
            <div className="panel divide-y divide-line/70 overflow-hidden p-1.5">
              {data.top_performers.slice(0, 6).map((p: any) => (
                <Link key={p.id} to={to(`/performers/${p.id}`)} className="flex items-center gap-3 rounded-2xl px-3 py-2.5 transition hover:bg-surface2">
                  <Avatar name={p.name_ar} photoUrl={p.photo_url} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-1 text-sm font-bold text-ink">{locale === "ar" ? p.name_ar : p.name_en || p.name_ar}</div>
                    <div className="line-clamp-1 text-[11px] text-muted">
                      {locale === "ar" ? p.role_label_ar : p.role_label_en} • {countPhrase(p.ready_tracks, locale, "recording")}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-bold text-gold">{compactNum(p.total_plays, locale)}</span>
                </Link>
              ))}
            </div>
          ) : (
            <EmptyState title={t("empty_here")} />
          )}
        </div>
      </section>

      {/* Editors' picks */}
      {data?.editors_picks && (
        <section>
          <SectionHeader
            icon={<Star size={22} />}
            title={t("editors_picks")}
            subtitle={locale === "ar" ? data.editors_picks.description_ar : data.editors_picks.description_en}
          />
          {data.editors_picks.items.length ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.editors_picks.items.slice(0, 6).map((tr: Track, i: number) => (
                <div key={tr.id} className="flex flex-col gap-2">
                  <TrackCardComponent track={tr} queue={data.editors_picks.items} index={i} />
                  {(tr as any).note_ar || (tr as any).note_en ? (
                    <p className="px-2 text-xs leading-6 text-muted">
                      <span className="me-1 text-gold">✦</span>
                      {locale === "ar" ? (tr as any).note_ar : (tr as any).note_en}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title={t("empty_here")} description={l("لم يختر المحررون تسجيلات لهذا القسم بعد.", "Editors have not picked recordings for this section yet.")} />
          )}
        </section>
      )}

      {/* Collections */}
      {data?.collections?.map((sec: any) =>
        sec.items?.length ? (
          <section key={sec.id}>
            <SectionHeader title={locale === "ar" ? sec.name_ar : sec.name_en} subtitle={locale === "ar" ? sec.description_ar : sec.description_en} icon={<Heart size={22} />} />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {sec.items.slice(0, 5).map((tr: Track, i: number) => (
                <TrackCardComponent key={tr.id} track={tr} queue={sec.items} index={i} />
              ))}
            </div>
          </section>
        ) : null
      )}

      {/* Trust strip */}
      <section className="grid gap-4 rounded-[2rem] border border-gold/25 bg-gradient-to-br from-brand/10 via-surface to-gold/10 p-6 sm:grid-cols-3 sm:p-8">
        {[
          [ShieldCheck, l("إثبات أصالة موقَّع", "Signed proof of authenticity"), l("كل ملف منشور يحمل غلاف إثبات وتوقيعاً رقمياً وبصمة محتوى تُطابق سجلاً غير قابل للتعديل — حتى لو أزيلت الوسوم.", "Every published file carries a provenance envelope, digital signature and content fingerprint matched to an immutable registry — even if tags are stripped.")],
          [BadgeCheck, l("مراجعة القُرّاء قبل النشر", "Editorial review before publishing"), l("لا يُنشر أي تسجيل تلقائياً. يراجع القُرّاء التصنيف والمقامات والرواية والكلمات المتزامنة قبل الاعتماد.", "Nothing publishes automatically. Our readers verify classification, maqamat, riwaya and synchronized lyrics before approval.")],
          [Heart, l("خصوصيتك محفوظة", "Your privacy is respected"), l("تقييماتك وملاحظاتك خاصة بك وحدك، لا تُفهرس ولا تظهر للآخرين ولا تُكتب إلا في نسخة تنزيلك.", "Your ratings and notes are private to you — never indexed, never shown to others, and embedded only in your own download copy.")],
        ].map(([Icon, title, desc]: any, i) => (
          <div key={i} className="flex gap-3.5">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-surface text-gold shadow-soft">
              <Icon size={21} />
            </div>
            <div>
              <h3 className="font-display text-lg font-bold">{title}</h3>
              <p className="mt-1 text-sm leading-7 text-muted">{desc}</p>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
