import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Search, SlidersHorizontal, Star, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../context/AppContexts";
import { num } from "../lib/format";
import { Button, cn } from "./ui";

export type BrowseState = {
  q: string;
  sort: string;
  order: string;
  page: number;
  per_page: number;
  min_rating: string;
  year_from: string;
  year_to: string;
  hadith_book: string;
  hadith_chapter: string;
  hadith_number: string;
  multi: Record<string, string[]>;
};

export const FACET_BY_PARAM: Record<string, string> = {
  performer: "performers",
  place: "places",
  city: "cities",
  country: "countries",
  location_category: "location_categories",
  audio_type: "audio_types",
  genre: "genres",
  tag: "tags",
  surah: "surahs",
  maqam: "maqamat",
  riwaya: "riwayat",
  duration: "duration_buckets",
};

export const MULTI_PARAMS = Object.keys(FACET_BY_PARAM);

export function readBrowseState(sp: URLSearchParams): BrowseState {
  const multi: Record<string, string[]> = {};
  for (const p of MULTI_PARAMS) {
    const raw = sp.get(p);
    multi[p] = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [];
  }
  return {
    q: sp.get("q") || "",
    sort: sp.get("sort") || "upload_date",
    order: sp.get("order") || "",
    page: Math.max(1, parseInt(sp.get("page") || "1", 10) || 1),
    per_page: Math.min(48, Math.max(1, parseInt(sp.get("per_page") || "24", 10) || 24)),
    min_rating: sp.get("min_rating") || "",
    year_from: sp.get("year_from") || "",
    year_to: sp.get("year_to") || "",
    hadith_book: sp.get("hadith_book") || "",
    hadith_chapter: sp.get("hadith_chapter") || "",
    hadith_number: sp.get("hadith_number") || "",
    multi,
  };
}

export const DURATION_LABELS: Record<string, [string, string]> = {
  short: ["أقل من ٥ دقائق", "Under 5 minutes"],
  medium: ["٥ – ١٥ دقيقة", "5 – 15 minutes"],
  long: ["١٥ – ٣٠ دقيقة", "15 – 30 minutes"],
  extended: ["أكثر من ٣٠ دقيقة", "Over 30 minutes"],
};

function FacetSection({ title, icon, children, defaultOpen = true, badge }: { title: string; icon?: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean; badge?: number }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-line/70 py-3 last:border-0">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-2 py-1 text-start text-sm font-bold text-ink" aria-expanded={open}>
        <span className="flex items-center gap-2">
          {icon && <span className="text-gold">{icon}</span>}
          {title}
          {badge ? <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold text-white dark:text-[#041817]">{num(badge, "ar")}</span> : null}
        </span>
        {open ? <ChevronUp size={16} className="text-muted" /> : <ChevronDown size={16} className="text-muted" />}
      </button>
      {open && <div className="mt-2.5">{children}</div>}
    </div>
  );
}

function OptionList({
  items,
  selected,
  onToggle,
  searchable,
  maxVisible = 7,
  emptyLabel,
}: {
  items: { value: string; label: string; sub?: string; count: number }[];
  selected: string[];
  onToggle: (value: string) => void;
  searchable?: boolean;
  maxVisible?: number;
  emptyLabel?: string;
}) {
  const { locale, l } = useI18n();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const all = useMemo(() => {
    const list = [...items];
    const have = new Set(list.map((i) => i.value));
    for (const s of selected) {
      if (!have.has(s)) list.push({ value: s, label: s, count: 0 });
    }
    return list;
  }, [items, selected]);
  const filtered = query.trim() ? all.filter((it) => (it.label + " " + (it.sub || "") + " " + it.value).toLowerCase().includes(query.trim().toLowerCase())) : all;
  const visible = expanded ? filtered : filtered.slice(0, maxVisible);
  if (!all.length) return <p className="rounded-xl bg-surface2 px-3 py-2 text-xs text-muted">{emptyLabel || l("لا توجد خيارات ضمن النتائج الحالية", "No options in the current results")}</p>;
  return (
    <div>
      {searchable && all.length > 6 && (
        <div className="relative mb-2">
          <Search size={13} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} className="input h-8 rounded-xl py-1 pe-2.5 ps-8 text-xs" placeholder={l("تصفية الخيارات…", "Filter options…")} />
        </div>
      )}
      <div className={cn("space-y-0.5", searchable && all.length > 8 && "max-h-56 overflow-y-auto pe-1")}>
        {visible.map((it) => {
          const active = selected.includes(it.value);
          return (
            <button
              key={it.value}
              type="button"
              onClick={() => onToggle(it.value)}
              className={cn("flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-start text-[13px] transition", active ? "bg-brand/12 font-semibold text-brand" : "text-ink/80 hover:bg-surface2")}
              aria-pressed={active}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded border text-[10px]", active ? "border-brand bg-brand text-white dark:text-[#041817]" : "border-line bg-surface")}>{active ? "✓" : ""}</span>
                <span className="min-w-0">
                  <span className="line-clamp-1">{it.label}</span>
                  {it.sub && <span className="line-clamp-1 text-[10px] text-muted">{it.sub}</span>}
                </span>
              </span>
              <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums", active ? "bg-brand/15" : "bg-surface2 text-muted")}>{num(it.count, locale)}</span>
            </button>
          );
        })}
      </div>
      {filtered.length > maxVisible && (
        <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-1.5 inline-flex items-center gap-1 px-2 text-xs font-semibold text-brand hover:underline">
          {expanded ? l("عرض أقل", "Show less") : l(`عرض الكل (${filtered.length})`, `Show all (${filtered.length})`)}
        </button>
      )}
    </div>
  );
}

export function FiltersPanel({
  facets,
  state,
  onToggle,
  onSet,
  onClear,
  onLogin,
  hideClear,
}: {
  facets: any;
  state: BrowseState;
  onToggle: (param: string, value: string) => void;
  onSet: (param: string, value: string) => void;
  onClear: () => void;
  onLogin?: () => void;
  hideClear?: boolean;
}) {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const [yearFrom, setYearFrom] = useState(state.year_from);
  const [yearTo, setYearTo] = useState(state.year_to);
  useEffect(() => {
    setYearFrom(state.year_from);
    setYearTo(state.year_to);
  }, [state.year_from, state.year_to]);

  const f = facets || {};
  const activeCount = MULTI_PARAMS.reduce((n, p) => n + (state.multi[p]?.length || 0), 0) + (state.min_rating ? 1 : 0) + (state.year_from ? 1 : 0) + (state.year_to ? 1 : 0) + (state.hadith_book ? 1 : 0) + (state.hadith_chapter ? 1 : 0) + (state.hadith_number ? 1 : 0) + (state.q ? 1 : 0);
  const hadith = f.hadith || { books: [], chapters: [], numbers: [] };
  const chapters = hadith.chapters.filter((c: any) => !state.hadith_book || c.book === state.hadith_book);
  const numbers = hadith.numbers.filter((n: any) => (!state.hadith_book || n.book === state.hadith_book) && (!state.hadith_chapter || n.chapter === state.hadith_chapter));
  const selectCls = "input h-9 rounded-xl px-3 py-1.5 text-xs";

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
        <div className="flex items-center gap-2 font-display text-lg font-bold">
          <SlidersHorizontal size={18} className="text-gold" /> {t("filters")}
          {activeCount > 0 && <span className="rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold text-white dark:text-[#1d1608]">{num(activeCount, locale)}</span>}
        </div>
        {!hideClear && activeCount > 0 && (
          <button type="button" onClick={onClear} className="text-xs font-semibold text-danger hover:underline">
            {t("clear_all")}
          </button>
        )}
      </div>

      <FacetSection title={l("نوع الصوت", "Audio type")} badge={state.multi.audio_type?.length || 0}>
        <div className="flex flex-wrap gap-1.5">
          {(f.audio_types || []).map((it: any) => {
            const active = state.multi.audio_type?.includes(it.id);
            return (
              <button key={it.id} type="button" onClick={() => onToggle("audio_type", it.id)} className={cn("chip py-1.5 transition", active && "chip-active")} aria-pressed={active}>
                {locale === "ar" ? it.name_ar : it.name_en || it.name_ar}
                <span className="rounded-full bg-surface2 px-1.5 text-[10px] text-muted">{num(it.count, locale)}</span>
              </button>
            );
          })}
          {!(f.audio_types || []).length && <p className="text-xs text-muted">{l("لا توجد تصنيفات في النتائج الحالية.", "No audio types in the current results.")}</p>}
        </div>
      </FacetSection>

      <FacetSection title={l("التصنيف النوعي", "Genre")} badge={state.multi.genre?.length || 0} defaultOpen={false}>
        <OptionList
          items={(f.genres || []).map((g: any) => ({ value: g.id, label: locale === "ar" ? g.path_ar || g.name_ar : g.path_en || g.name_en || g.name_ar, count: g.count }))}
          selected={state.multi.genre || []}
          onToggle={(v) => onToggle("genre", v)}
          searchable
          maxVisible={8}
        />
      </FacetSection>

      <FacetSection title={t("performers")} badge={state.multi.performer?.length || 0}>
        <OptionList
          items={(f.performers || []).map((p: any) => ({ value: p.id, label: locale === "ar" ? p.name_ar : p.name_en || p.name_ar, sub: locale === "ar" ? p.role_label_ar : p.role_label_en || p.role_label_ar, count: p.count }))}
          selected={state.multi.performer || []}
          onToggle={(v) => onToggle("performer", v)}
          searchable
          maxVisible={8}
        />
      </FacetSection>

      <FacetSection title={l("المقامات", "Maqamat")} badge={state.multi.maqam?.length || 0}>
        <OptionList items={(f.maqamat || []).map((m: any) => ({ value: m.value, label: m.value, count: m.count }))} selected={state.multi.maqam || []} onToggle={(v) => onToggle("maqam", v)} maxVisible={8} emptyLabel={l("لا توجد مقامات ضمن النتائج.", "No maqamat in these results.")} />
      </FacetSection>

      <FacetSection title={l("الرواية", "Riwaya")} badge={state.multi.riwaya?.length || 0} defaultOpen={false}>
        <OptionList items={(f.riwayat || []).map((r: any) => ({ value: r.id, label: r.name_ar, count: r.count }))} selected={state.multi.riwaya || []} onToggle={(v) => onToggle("riwaya", v)} maxVisible={8} />
      </FacetSection>

      <FacetSection title={l("السور", "Surahs")} badge={state.multi.surah?.length || 0}>
        <OptionList items={(f.surahs || []).map((s: any) => ({ value: String(s.number), label: locale === "ar" ? s.name_ar : s.name_en || s.name_ar, sub: `${num(s.number, locale)}`, count: s.count }))} selected={state.multi.surah || []} onToggle={(v) => onToggle("surah", v)} searchable maxVisible={8} emptyLabel={l("لا توجد سور ضمن النتائج.", "No surahs in these results.")} />
      </FacetSection>

      <FacetSection title={l("مكان التسجيل", "Recording place")} badge={(state.multi.place?.length || 0) + (state.multi.city?.length || 0) + (state.multi.country?.length || 0)} defaultOpen={false}>
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-[11px] font-bold text-muted">{l("المدينة", "City")}</div>
            <OptionList items={(f.cities || []).map((c: any) => ({ value: c.value, label: locale === "ar" ? c.name_ar : c.name_en || c.name_ar, count: c.count }))} selected={state.multi.city || []} onToggle={(v) => onToggle("city", v)} searchable maxVisible={6} emptyLabel={l("لا توجد مدن ضمن النتائج.", "No cities in these results.")} />
          </div>
          <div>
            <div className="mb-1.5 text-[11px] font-bold text-muted">{l("الدولة", "Country")}</div>
            <OptionList items={(f.countries || []).map((c: any) => ({ value: c.value, label: locale === "ar" ? c.name_ar : c.name_en || c.name_ar, count: c.count }))} selected={state.multi.country || []} onToggle={(v) => onToggle("country", v)} maxVisible={6} emptyLabel={l("لا توجد دول ضمن النتائج.", "No countries in these results.")} />
          </div>
          <div>
            <div className="mb-1.5 text-[11px] font-bold text-muted">{l("أماكن محددة", "Specific places")}</div>
            <OptionList items={(f.places || []).map((p: any) => ({ value: p.id, label: locale === "ar" ? p.display_ar || p.name_ar : p.display_en || p.name_ar, sub: locale === "ar" ? p.city_ar : p.city_en, count: p.count }))} selected={state.multi.place || []} onToggle={(v) => onToggle("place", v)} searchable maxVisible={6} emptyLabel={l("لا توجد أماكن ضمن النتائج.", "No places in these results.")} />
          </div>
        </div>
      </FacetSection>

      <FacetSection title={l("فئة المكان", "Location category")} badge={state.multi.location_category?.length || 0} defaultOpen={false}>
        <OptionList items={(f.location_categories || []).map((c: any) => ({ value: c.id, label: locale === "ar" ? c.name_ar : c.name_en || c.name_ar, count: c.count }))} selected={state.multi.location_category || []} onToggle={(v) => onToggle("location_category", v)} maxVisible={8} emptyLabel={l("لا توجد فئات ضمن النتائج.", "No categories in these results.")} />
      </FacetSection>

      <FacetSection title={l("سنة التسجيل", "Recording year")} badge={state.year_from || state.year_to ? 1 : 0} defaultOpen={false}>
        <div className="flex items-end gap-2">
          <label className="flex-1">
            <span className="mb-1 block text-[11px] text-muted">{l("من", "From")}</span>
            <input type="number" inputMode="numeric" className="input h-9 rounded-xl px-3 py-1.5 text-xs" placeholder={f.years?.min ? String(f.years.min) : "1960"} value={yearFrom} onChange={(e) => setYearFrom(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onSet("year_from", yearFrom)} />
          </label>
          <label className="flex-1">
            <span className="mb-1 block text-[11px] text-muted">{l("إلى", "To")}</span>
            <input type="number" inputMode="numeric" className="input h-9 rounded-xl px-3 py-1.5 text-xs" placeholder={f.years?.max ? String(f.years.max) : "2026"} value={yearTo} onChange={(e) => setYearTo(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onSet("year_to", yearTo)} />
          </label>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              if (yearFrom) onSet("year_from", yearFrom);
              else if (state.year_from) onSet("year_from", "");
              if (yearTo) onSet("year_to", yearTo);
              else if (state.year_to) onSet("year_to", "");
            }}
          >
            {t("apply")}
          </Button>
        </div>
        {f.years?.min && <p className="mt-2 text-[11px] text-muted">{l(`المتاح في النتائج الحالية: ${num(f.years.min, locale)} – ${num(f.years.max, locale)}`, `Available in current results: ${f.years.min} – ${f.years.max}`)}</p>}
      </FacetSection>

      <FacetSection title={l("المدة", "Duration")} badge={state.multi.duration?.length || 0} defaultOpen={false}>
        <OptionList items={(f.duration_buckets || []).map((d: any) => ({ value: d.key, label: l(...DURATION_LABELS[d.key] || [d.key, d.key]), count: d.count }))} selected={state.multi.duration || []} onToggle={(v) => onToggle("duration", v)} maxVisible={4} />
      </FacetSection>

      <FacetSection title={l("الوسوم المخصصة", "Custom tags")} badge={state.multi.tag?.length || 0} defaultOpen={false}>
        <OptionList items={(f.tags || []).map((t: any) => ({ value: t.value, label: t.value, count: t.count }))} selected={state.multi.tag || []} onToggle={(v) => onToggle("tag", v)} searchable maxVisible={8} emptyLabel={l("لا توجد وسوم ضمن النتائج.", "No tags in these results.")} />
      </FacetSection>

      <FacetSection title={l("مراجع الحديث", "Hadith references")} badge={(state.hadith_book ? 1 : 0) + (state.hadith_chapter ? 1 : 0) + (state.hadith_number ? 1 : 0)} defaultOpen={false}>
        <div className="space-y-2.5">
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">{l("الكتاب", "Book")}</span>
            <select className={selectCls} value={state.hadith_book} onChange={(e) => { onSet("hadith_book", e.target.value); onSet("hadith_chapter", ""); onSet("hadith_number", ""); }}>
              <option value="">{l("كل الكتب", "All books")}</option>
              {hadith.books.map((b: any) => (
                <option key={b.value} value={b.value}>{b.value} ({b.count})</option>
              ))}
              {state.hadith_book && !hadith.books.some((b: any) => b.value === state.hadith_book) && <option value={state.hadith_book}>{state.hadith_book}</option>}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">{l("الباب", "Chapter")}</span>
            <select className={selectCls} value={state.hadith_chapter} onChange={(e) => { onSet("hadith_chapter", e.target.value); onSet("hadith_number", ""); }} disabled={!chapters.length}>
              <option value="">{l("كل الأبواب", "All chapters")}</option>
              {chapters.map((c: any) => (
                <option key={`${c.book}-${c.value}`} value={c.value}>{state.hadith_book ? c.value : `${c.book} — ${c.value}`} ({c.count})</option>
              ))}
              {state.hadith_chapter && !chapters.some((c: any) => c.value === state.hadith_chapter) && <option value={state.hadith_chapter}>{state.hadith_chapter}</option>}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">{l("رقم الحديث", "Hadith number")}</span>
            <select className={selectCls} value={state.hadith_number} onChange={(e) => onSet("hadith_number", e.target.value)} disabled={!numbers.length}>
              <option value="">{l("كل الأرقام", "All numbers")}</option>
              {numbers.map((n: any) => (
                <option key={`${n.book}-${n.chapter}-${n.value}`} value={String(n.value)}>{state.hadith_chapter ? `${l("حديث", "Hadith")} ${n.value}` : `${n.chapter} — ${n.value}`} ({n.count})</option>
              ))}
              {state.hadith_number && !numbers.some((n: any) => String(n.value) === state.hadith_number) && <option value={state.hadith_number}>{state.hadith_number}</option>}
            </select>
          </label>
        </div>
      </FacetSection>

      <FacetSection title={l("تقييمي الخاص (1–5 نجوم)", "My private rating (1–5 stars)")} icon={<Star size={15} />} badge={state.min_rating ? 1 : 0}>
        {user ? (
          <div className="space-y-1">
            {[5, 4, 3, 2, 1].map((n) => {
              const active = state.min_rating === String(n);
              return (
                <button key={n} type="button" onClick={() => onSet("min_rating", active ? "" : String(n))} className={cn("flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-[13px] transition", active ? "bg-gold/15 font-semibold text-gold" : "text-ink/80 hover:bg-surface2")}>
                  <span className="flex items-center gap-1" dir="ltr">
                    {Array.from({ length: n }).map((_, i) => (
                      <Star key={i} size={14} className="fill-gold text-gold" />
                    ))}
                    <span className="ms-1.5" dir={locale === "ar" ? "rtl" : "ltr"}>{l(`${num(n, locale)} فأكثر`, `${n} or more`)}</span>
                  </span>
                  {active && <span className="text-[10px]">✓</span>}
                </button>
              );
            })}
            <p className="px-1 pt-1 text-[10px] leading-5 text-muted">{l("يُستخدم تقييمك الخاص للتصفية فقط، ولا يظهر لأي مستخدم آخر.", "Used only to filter your own view; never shown to anyone else.")}</p>
          </div>
        ) : (
          <div className="rounded-2xl bg-surface2 p-3 text-xs leading-6 text-muted">
            {l("سجّل الدخول لتصفية المكتبة حسب تقييمك الخاص.", "Sign in to filter the library by your private rating.")}{" "}
            {onLogin && (
              <button type="button" onClick={onLogin} className="font-bold text-brand hover:underline">
                {t("login")}
              </button>
            )}
          </div>
        )}
      </FacetSection>
    </div>
  );
}

export function ActiveChips({ facets, state, onToggle, onSet, onClear, onRemoveQuery }: { facets: any; state: BrowseState; onToggle: (p: string, v: string) => void; onSet: (p: string, v: string) => void; onClear: () => void; onRemoveQuery?: () => void }) {
  const { t, l, locale } = useI18n();
  const f = facets || {};
  const chips: { key: string; label: string; onRemove: () => void }[] = [];
  if (state.q) chips.push({ key: "q", label: `“${state.q}”`, onRemove: () => (onRemoveQuery ? onRemoveQuery() : onSet("q", "")) });
  const lookup = (facet: string, value: string): string => {
    switch (facet) {
      case "audio_types": {
        const x = (f.audio_types || []).find((i: any) => i.id === value);
        return x ? (locale === "ar" ? x.name_ar : x.name_en || x.name_ar) : value;
      }
      case "genres": {
        const x = (f.genres || []).find((i: any) => i.id === value);
        return x ? (locale === "ar" ? x.name_ar : x.name_en || x.name_ar) : value;
      }
      case "performers": {
        const x = (f.performers || []).find((i: any) => i.id === value);
        return x ? (locale === "ar" ? x.name_ar : x.name_en || x.name_ar) : value;
      }
      case "places": {
        const x = (f.places || []).find((i: any) => i.id === value);
        return x ? (locale === "ar" ? x.display_ar || x.name_ar : x.display_en || x.name_ar) : value;
      }
      case "cities": {
        const x = (f.cities || []).find((i: any) => i.value === value);
        return x ? (locale === "ar" ? x.name_ar : x.name_en || x.name_ar) : value;
      }
      case "countries": {
        const x = (f.countries || []).find((i: any) => i.value === value);
        return x ? (locale === "ar" ? x.name_ar : x.name_en || x.name_ar) : value;
      }
      case "location_categories": {
        const x = (f.location_categories || []).find((i: any) => i.id === value);
        return x ? (locale === "ar" ? x.name_ar : x.name_en || x.name_ar) : value;
      }
      case "surahs": {
        const x = (f.surahs || []).find((i: any) => String(i.number) === value);
        return x ? (locale === "ar" ? x.name_ar : x.name_en || x.name_ar) : `${l("سورة", "Surah")} ${value}`;
      }
      case "riwayat": {
        const x = (f.riwayat || []).find((i: any) => i.id === value);
        return x ? x.name_ar : value;
      }
      case "duration_buckets": {
        const lab = DURATION_LABELS[value];
        return lab ? l(lab[0], lab[1]) : value;
      }
      default:
        return value;
    }
  };
  for (const [param, facet] of Object.entries(FACET_BY_PARAM)) {
    for (const value of state.multi[param] || []) {
      chips.push({ key: `${param}:${value}`, label: lookup(facet, value), onRemove: () => onToggle(param, value) });
    }
  }
  if (state.min_rating) chips.push({ key: "min_rating", label: l(`تقييمي ${num(state.min_rating, locale)}+ نجوم`, `My rating ${state.min_rating}+ stars`), onRemove: () => onSet("min_rating", "") });
  if (state.year_from) chips.push({ key: "year_from", label: l(`من ${num(state.year_from, locale)}`, `From ${state.year_from}`), onRemove: () => onSet("year_from", "") });
  if (state.year_to) chips.push({ key: "year_to", label: l(`إلى ${num(state.year_to, locale)}`, `To ${state.year_to}`), onRemove: () => onSet("year_to", "") });
  if (state.hadith_book) chips.push({ key: "hadith_book", label: `${l("كتاب", "Book")}: ${state.hadith_book}`, onRemove: () => { onSet("hadith_book", ""); onSet("hadith_chapter", ""); onSet("hadith_number", ""); } });
  if (state.hadith_chapter) chips.push({ key: "hadith_chapter", label: `${l("باب", "Chapter")}: ${state.hadith_chapter}`, onRemove: () => { onSet("hadith_chapter", ""); onSet("hadith_number", ""); } });
  if (state.hadith_number) chips.push({ key: "hadith_number", label: `${l("حديث", "Hadith")} ${state.hadith_number}`, onRemove: () => onSet("hadith_number", "") });
  if (!chips.length) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <span key={c.key} className="chip border-brand/30 bg-brand/10 py-1.5 text-brand">
          {c.label}
          <button type="button" onClick={c.onRemove} className="ms-0.5 rounded-full p-0.5 transition hover:bg-brand/15" aria-label={l("إزالة العامل", "Remove filter")}>
            <X size={13} />
          </button>
        </span>
      ))}
      <button type="button" onClick={onClear} className="text-xs font-bold text-danger hover:underline">
        {t("clear_all")}
      </button>
    </div>
  );
}
