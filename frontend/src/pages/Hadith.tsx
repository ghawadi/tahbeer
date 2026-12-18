import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowDownAZ, ArrowUpAZ, BookMarked, BookOpen, LibraryBig, Search, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { errText, get, type Track } from "../lib/api";
import { countPhrase, num } from "../lib/format";
import { Button, EmptyState, Pagination, Spinner, cn } from "../components/ui";
import { TrackCard } from "../components/tracks";

const SORTS = [
  { value: "upload_date", ar: "تاريخ الإضافة", en: "Upload date" },
  { value: "title", ar: "العنوان", en: "Title" },
  { value: "recording_date", ar: "تاريخ التسجيل", en: "Recording date" },
  { value: "length", ar: "المدة", en: "Length" },
  { value: "performer", ar: "المؤدي", en: "Performer" },
  { value: "play_count", ar: "عدد مرات التشغيل", en: "Play count" },
];

export default function HadithPage() {
  const { t, l, locale, to } = useI18n();
  const [sp, setSp] = useSearchParams();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qInput, setQInput] = useState(sp.get("q") || "");
  const timerRef = useRef<number | null>(null);

  const book = sp.get("hadith_book") || "";
  const chapter = sp.get("hadith_chapter") || "";
  const number = sp.get("hadith_number") || "";
  const q = sp.get("q") || "";
  const sort = sp.get("sort") || "upload_date";
  const order = sp.get("order") || "";
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);

  useEffect(() => setQInput(q), [q]);
  useEffect(() => {
    if (qInput === q) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      update((p) => {
        if (qInput.trim()) p.set("q", qInput.trim());
        else p.delete("q");
      }, { replace: true });
    }, 420);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  const update = (mutator: (p: URLSearchParams) => void, opts: { replace?: boolean; keepPage?: boolean } = {}) => {
    const next = new URLSearchParams(sp);
    mutator(next);
    if (!opts.keepPage) next.delete("page");
    setSp(next, { replace: !!opts.replace });
  };

  const fetchData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const params = new URLSearchParams(sp);
        params.set("audio_type", "hadith");
        params.set("per_page", "24");
        const d = await get(`/api/hadith/browse?${params.toString()}`, signal);
        setData(d);
        setError(null);
      } catch (e: any) {
        if (e?.name === "AbortError") return;
        setError(errText(e, locale));
      } finally {
        setLoading(false);
      }
    },
    [sp, locale]
  );
  useEffect(() => {
    const ctrl = new AbortController();
    fetchData(ctrl.signal);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp.toString()]);

  const hadith = data?.facets?.hadith || { books: [], chapters: [], numbers: [] };
  const chapters = useMemo(() => (hadith.chapters || []).filter((c: any) => !book || c.book === book), [hadith, book]);
  const numbers = useMemo(() => (hadith.numbers || []).filter((n: any) => (!book || n.book === book) && (!chapter || n.chapter === chapter)), [hadith, book, chapter]);
  const items: Track[] = data?.items || [];
  const effectiveOrder = order || (["title", "performer"].includes(sort) ? "asc" : "desc");

  const selectBook = (b: string) => update((p) => { if (book === b) p.delete("hadith_book"); else p.set("hadith_book", b); p.delete("hadith_chapter"); p.delete("hadith_number"); });
  const selectChapter = (c: string) => update((p) => { if (chapter === c) p.delete("hadith_chapter"); else p.set("hadith_chapter", c); p.delete("hadith_number"); });
  const selectNumber = (n: string) => update((p) => { if (number === n) p.delete("hadith_number"); else p.set("hadith_number", n); });
  const clearAll = () => { setQInput(""); setSp(new URLSearchParams()); };
  const hasActive = !!(book || chapter || number || q);
  const selectedChapterCount = (c: any) => c.count;

  return (
    <div className="container-page py-7">
      {/* Hero */}
      <div className="relative mb-6 overflow-hidden rounded-[2rem] border border-line/70 bg-surface/80 p-6 shadow-soft sm:p-8">
        <div className="pattern-arch pointer-events-none absolute inset-0 opacity-70" />
        <div className="absolute -end-24 -top-24 h-64 w-64 rounded-full bg-brand/15 blur-3xl" />
        <div className="relative">
          <div className="kicker"><BookMarked size={14} /> {l("مكتبة الحديث الصوتي", "Hadith audio library")}</div>
          <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{l("الأحاديث النبوية مسموعةً ومرتّبة", "Prophetic hadith, recited and precisely indexed")}</h1>
          <p className="mt-3 max-w-3xl text-sm leading-7 text-muted sm:text-[15px]">
            {l("استعرض التسجيلات الصوتية للأحاديث عبر ثلاثة مستويات مترابطة: الكتاب، ثم الباب، ثم رقم الحديث. كل رابط قابل للمشاركة والحفظ، وكل بطاقة توضح الكتاب والفصول والأرقام التي يغطيها التسجيل.", "Browse recited hadith through three cascading facets: book, chapter, then hadith number. Every state is deep-linkable, and every card shows the book and chapter/number ranges covered.")}
          </p>
          <div className="relative mt-5 max-w-2xl">
            <Search size={18} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-gold" />
            <input value={qInput} onChange={(e) => setQInput(e.target.value)} className="input h-12 rounded-2xl bg-surface ps-11 pe-10 text-sm shadow-soft" placeholder={l("ابحث في عناوين الأحاديث أو الكتب أو الأبواب أو النصوص…", "Search hadith titles, books, chapters or text…")} aria-label={t("search")} />
            {(qInput || q) && (
              <button type="button" onClick={() => { setQInput(""); update((p) => p.delete("q")); }} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted hover:bg-surface2" aria-label={t("clear_all")}>
                <X size={16} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Cascading facets */}
      <section className="panel mb-6 p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-display text-lg font-bold"><LibraryBig size={19} className="text-gold" /> {l("التصفية المتدرجة", "Cascading facets")}</div>
          {hasActive && (
            <button type="button" onClick={clearAll} className="text-xs font-bold text-danger hover:underline">
              {t("clear_all")}
            </button>
          )}
        </div>
        <div className="grid gap-5 lg:grid-cols-[1fr_1.2fr_1.2fr]">
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-muted"><span className="grid h-5 w-5 place-items-center rounded-full bg-gold/15 text-[10px] text-gold">١</span> {l("الكتاب", "Book")}</div>
            <div className="flex flex-wrap gap-1.5">
              {(hadith.books || []).length === 0 && <span className="text-xs text-muted">{l("لا توجد كتب مطابقة", "No matching books")}</span>}
              {(hadith.books || []).map((b: any) => (
                <button key={b.value} type="button" onClick={() => selectBook(b.value)} className={cn("chip py-1.5 transition", book === b.value && "chip-active")} aria-pressed={book === b.value}>
                  {b.value} <span className="rounded-full bg-surface2 px-1.5 text-[10px] text-muted">{num(b.count, locale)}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-muted"><span className="grid h-5 w-5 place-items-center rounded-full bg-gold/15 text-[10px] text-gold">٢</span> {l("الباب", "Chapter")}</div>
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pe-1">
              {chapters.length === 0 && <span className="text-xs text-muted">{l(book ? "لا توجد أبواب لهذا الكتاب ضمن النتائج" : "اختر كتاباً أو تصفّح كل الأبواب", book ? "No chapters for this book in the results" : "Pick a book or browse all chapters")}</span>}
              {chapters.map((c: any) => (
                <button key={`${c.book}-${c.value}`} type="button" onClick={() => selectChapter(c.value)} className={cn("chip py-1.5 transition", chapter === c.value && "chip-active")} aria-pressed={chapter === c.value} title={c.book}>
                  {!book && <span className="text-[10px] text-muted">{c.book} —</span>}
                  {c.value} <span className="rounded-full bg-surface2 px-1.5 text-[10px] text-muted">{num(selectedChapterCount(c), locale)}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-muted"><span className="grid h-5 w-5 place-items-center rounded-full bg-gold/15 text-[10px] text-gold">٣</span> {l("رقم الحديث", "Hadith number")}</div>
            <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pe-1">
              {numbers.length === 0 && <span className="text-xs text-muted">{l(chapter ? "لا توجد أرقام لهذا الباب" : "اختر باباً أو تصفّح كل الأرقام", chapter ? "No numbers for this chapter" : "Pick a chapter or browse all numbers")}</span>}
              {numbers.map((n: any) => (
                <button key={`${n.book}-${n.chapter}-${n.value}`} type="button" onClick={() => selectNumber(String(n.value))} className={cn("chip min-w-11 justify-center py-1.5 transition", number === String(n.value) && "chip-active")} aria-pressed={number === String(n.value)} title={`${n.book} — ${n.chapter}`}>
                  {l("حديث", "Hadith")} {num(n.value, locale)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-muted">
          {loading && !data ? t("loading") : data ? (
            <>
              <span className="font-bold text-ink">{countPhrase(data.total, locale, "recording")}</span>
              {book && <span> {l("في", "in")} <span className="font-semibold text-ink">{book}</span></span>}
              {chapter && <span> / <span className="font-semibold text-ink">{chapter}</span></span>}
              {number && <span> / {l("حديث", "hadith")} {num(number, locale)}</span>}
            </>
          ) : null}
          {loading && data && <Spinner size={14} className="ms-2 inline-block" />}
        </div>
        <div className="flex items-center gap-2">
          {data?.corpora?.length > 0 && (
            <span className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] text-muted md:inline-flex" title={l("المصادر المرجعية المفعلة لمطابقة النصوص", "Enabled reference corpora used for text alignment")}>
              <BookOpen size={13} className="text-gold" /> {data.corpora.map((c: any) => c.name_ar).join("، ")}
            </span>
          )}
          <select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={sort} onChange={(e) => update((p) => { p.set("sort", e.target.value); p.delete("page"); })} aria-label={t("sort_by")}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>{l(`ترتيب: ${s.ar}`, `Sort: ${s.en}`)}</option>
            ))}
          </select>
          <button type="button" className="btn-icon h-10 w-10" onClick={() => update((p) => { p.set("order", effectiveOrder === "asc" ? "desc" : "asc"); p.delete("page"); })} title={effectiveOrder === "asc" ? l("تصاعدي", "Ascending") : l("تنازلي", "Descending")} aria-label={l("عكس الترتيب", "Reverse order")}>
            {effectiveOrder === "asc" ? <ArrowUpAZ size={17} /> : <ArrowDownAZ size={17} />}
          </button>
        </div>
      </div>

      {/* Results */}
      {error && !data ? (
        <EmptyState title={t("error_generic")} description={error} action={<Button onClick={() => fetchData()}>{t("retry")}</Button>} />
      ) : loading && !data ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="panel overflow-hidden"><div className="skeleton aspect-square rounded-none" /><div className="space-y-2 p-4"><div className="skeleton h-5 w-3/4" /><div className="skeleton h-3 w-1/2" /></div></div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<BookMarked size={26} />}
          title={l("لا توجد أحاديث صوتية مطابقة", "No matching hadith recordings")}
          description={l("جرّب تغيير الكتاب أو الباب أو رقم الحديث، أو امسح البحث للعودة إلى كل الأحاديث المنشورة.", "Try another book, chapter or hadith number, or clear the search to return to all published hadith recordings.")}
          action={<Button variant="secondary" onClick={clearAll}>{t("clear_all")}</Button>}
        />
      ) : (
        <>
          <motion.div layout className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((tr, i) => (
              <TrackCard key={tr.id} track={tr} queue={items} index={i} />
            ))}
          </motion.div>
          <Pagination page={data.page} pages={data.pages} onChange={(p) => { update((u) => { if (p <= 1) u.delete("page"); else u.set("page", String(p)); }, { keepPage: true }); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
        </>
      )}
    </div>
  );
}
