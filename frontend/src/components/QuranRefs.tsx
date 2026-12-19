import React, { useEffect, useMemo, useState } from "react";
import { BookOpen } from "lucide-react";
import { get, type Locale } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { num } from "../lib/format";
import { cn } from "./ui";

export type SurahMeta = { number: number; name_ar: string; name_en?: string; ayah_count?: number };
export type QuranRefItem = { surah: number; ayahs?: number[] };
export type HadithRefItem = { chapter: string; numbers?: number[] };

let surahCache: SurahMeta[] | null = null;
let surahPending: Promise<SurahMeta[]> | null = null;

export function loadSurahs(): Promise<SurahMeta[]> {
  if (surahCache) return Promise.resolve(surahCache);
  if (!surahPending) {
    surahPending = get("/api/surahs")
      .then((d: any) => {
        surahCache = Array.isArray(d?.surahs) ? d.surahs : [];
        return surahCache;
      })
      .catch(() => {
        surahCache = [];
        return surahCache;
      });
  }
  return surahPending;
}

export function useSurahList(initial?: SurahMeta[]): SurahMeta[] {
  const [surahs, setSurahs] = useState<SurahMeta[]>(() => initial || surahCache || []);
  useEffect(() => {
    if (initial && initial.length) {
      setSurahs(initial);
      return;
    }
    let alive = true;
    loadSurahs().then((list) => alive && setSurahs(list));
    return () => {
      alive = false;
    };
  }, [initial]);
  return surahs;
}

export function surahNameOf(surahs: SurahMeta[] | any[], number: number, locale: Locale | string): string {
  const s = (surahs || []).find((x: any) => Number(x.number) === Number(number));
  const base = s ? (locale === "ar" ? s.name_ar : s.name_en || s.name_ar) : "";
  return `${locale === "ar" ? "سورة" : "Surah"}${base ? ` ${base}` : ""}`;
}

export function formatAyahRanges(ayahs: number[] | undefined | null, locale: Locale | string): string {
  const arr = Array.from(new Set((ayahs || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))).sort((a, b) => a - b);
  if (!arr.length) return "";
  const loc: Locale = locale === "ar" ? "ar" : "en";
  const chunks: string[] = [];
  let start = arr[0];
  let prev = arr[0];
  const flush = () => {
    if (start === prev) chunks.push(num(start, loc));
    else chunks.push(`${num(start, loc)}–${num(prev, loc)}`);
  };
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] === prev + 1) {
      prev = arr[i];
    } else {
      flush();
      start = prev = arr[i];
    }
  }
  flush();
  return chunks.join(locale === "ar" ? "، " : ", ");
}

export function formatQuranRefText(ref: QuranRefItem, surahs: SurahMeta[] | any[], locale: Locale | string): string {
  const ayahs = Array.from(new Set((ref?.ayahs || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))).sort((a, b) => a - b);
  const s = (surahs || []).find((x: any) => Number(x.number) === Number(ref?.surah));
  const name = surahNameOf(surahs, Number(ref?.surah || 0), locale);
  if (s?.ayah_count && ayahs.length === Number(s.ayah_count) && ayahs[0] === 1 && ayahs[ayahs.length - 1] === Number(s.ayah_count)) {
    return locale === "ar" ? `${name} • كاملة` : `${name} • full surah`;
  }
  const range = formatAyahRanges(ayahs, locale);
  if (!range) return name;
  const single = ayahs.length === 1;
  return locale === "ar"
    ? `${name} • ${single ? "الآية" : "الآيات"} ${range}`
    : `${name} • ${single ? "Ayah" : "Ayahs"} ${range}`;
}

export function formatQuranRefsText(refs: QuranRefItem[] | undefined | null, surahs: SurahMeta[] | any[], locale: Locale | string): string[] {
  return (refs || []).map((r) => formatQuranRefText(r, surahs, locale)).filter(Boolean);
}

export function formatHadithRefsText(refs: HadithRefItem[] | undefined | null, locale: Locale | string): string[] {
  return (refs || [])
    .map((r) => {
      const chapter = String(r?.chapter || "").trim();
      const numbers = Array.from(new Set((r?.numbers || []).map(Number).filter((n) => Number.isFinite(n) && n > 0))).sort((a, b) => a - b);
      const range = formatAyahRanges(numbers, locale);
      const nums = range ? (locale === "ar" ? `الأحاديث ${range}` : `Hadith ${range}`) : "";
      return [chapter, nums].filter(Boolean).join(" • ");
    })
    .filter(Boolean);
}

export function QuranRefs({
  refs,
  surahs: surahsProp,
  className,
  chipClassName,
}: {
  refs?: QuranRefItem[] | null;
  surahs?: SurahMeta[] | any[];
  className?: string;
  chipClassName?: string;
}) {
  const { locale, l } = useI18n();
  const fetched = useSurahList(surahsProp);
  const surahs = surahsProp && surahsProp.length ? surahsProp : fetched;
  const items = useMemo(() => (refs || []).map((r) => formatQuranRefText(r, surahs, locale)).filter(Boolean), [refs, surahs, locale]);
  if (!items.length) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1.5 align-middle", className)}>
      {items.map((text, i) => (
        <span
          key={i}
          className={
            chipClassName ||
            "inline-flex items-center gap-1.5 rounded-full border border-brand/25 bg-brand/[0.06] px-2.5 py-1 text-xs font-semibold leading-5 text-brand"
          }
        >
          <BookOpen size={12} className="shrink-0 text-gold" />
          {text}
        </span>
      ))}
    </span>
  );
}

export default QuranRefs;
