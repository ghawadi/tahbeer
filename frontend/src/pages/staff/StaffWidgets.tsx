import React, { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { compressNumbersClient } from "../../lib/staffUtils";
import { num } from "../../lib/format";
import { Button } from "../../components/ui";

export type QuranRef = { surah: number; ayahs: number[] };
export type HadithRef = { chapter: string; numbers: number[] };

export function QuranRefsEditor({ value, onChange, surahs, allowEmpty = false }: { value: QuranRef[]; onChange: (v: QuranRef[]) => void; surahs: any[]; allowEmpty?: boolean }) {
  const { l, locale } = useI18n();
  const [surah, setSurah] = useState<number>(surahs[0]?.number || 1);
  const [from, setFrom] = useState("1");
  const [to, setTo] = useState("1");
  const selected = surahs.find((s) => s.number === surah);
  const maxAyah = selected?.ayah_count || 7;
  const add = () => {
    const a = Math.max(1, Math.min(maxAyah, parseInt(from, 10) || 1));
    const b = Math.max(a, Math.min(maxAyah, parseInt(to, 10) || a));
    const ayahs: number[] = [];
    for (let i = a; i <= b; i++) ayahs.push(i);
    onChange([...value, { surah, ayahs }]);
  };
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-line/70 bg-bg/40 p-2.5">
        <label className="min-w-[140px] flex-1">
          <span className="mb-1 block text-[10px] font-bold text-muted">{l("السورة", "Surah")}</span>
          <select className="input h-9 rounded-xl px-2.5 py-1.5 text-xs" value={surah} onChange={(e) => { const n = Number(e.target.value); setSurah(n); setFrom("1"); setTo(String(surahs.find((s) => s.number === n)?.ayah_count || 1)); }}>
            {surahs.map((s) => (
              <option key={s.number} value={s.number}>{num(s.number, locale)}. {s.name_ar} ({num(s.ayah_count, locale)})</option>
            ))}
          </select>
        </label>
        <label className="w-20">
          <span className="mb-1 block text-[10px] font-bold text-muted">{l("من آية", "From ayah")}</span>
          <input type="number" min={1} max={maxAyah} className="input h-9 rounded-xl px-2.5 py-1.5 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="w-20">
          <span className="mb-1 block text-[10px] font-bold text-muted">{l("إلى آية", "To ayah")}</span>
          <input type="number" min={1} max={maxAyah} className="input h-9 rounded-xl px-2.5 py-1.5 text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <Button type="button" size="sm" variant="secondary" className="h-9" onClick={add} icon={<Plus size={14} />}>{l("إضافة", "Add")}</Button>
      </div>
      {value.length === 0 ? (
        <p className="rounded-xl bg-surface2/60 px-3 py-2 text-[11px] text-muted">{allowEmpty ? l("لا توجد مجموعات (اختياري لهذا النوع).", "No surah/ayah sets (optional for this type).") : l("أضف مجموعة سور وآيات واحدة على الأقل — إن كانت السورة كاملة فاختر من ١ إلى آخر آية.", "Add at least one surah/ayah set — for a whole surah pick 1 to its last ayah.")}</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((ref, i) => {
            const s = surahs.find((x) => x.number === ref.surah);
            const whole = s && ref.ayahs.length === s.ayah_count && ref.ayahs.includes(1) && ref.ayahs.includes(s.ayah_count);
            return (
              <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-gold/35 bg-gold/10 py-1 pe-1.5 ps-3 text-xs font-semibold text-gold">
                {s?.name_ar || ref.surah}{whole ? "" : `: ${compressNumbersClient(ref.ayahs)}`}
                <button type="button" onClick={() => onChange(value.filter((_, idx) => idx !== i))} className="rounded-full p-1 hover:bg-gold/20" aria-label={l("إزالة", "Remove")}><Trash2 size={12} /></button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function HadithRefsEditor({ value, onChange }: { value: HadithRef[]; onChange: (v: HadithRef[]) => void }) {
  const { l, locale } = useI18n();
  const [chapter, setChapter] = useState("");
  const [nums, setNums] = useState("");
  const add = () => {
    const ch = chapter.trim();
    if (!ch) return;
    let numbers: number[] = [];
    const raw = nums.trim();
    if (raw) {
      // Supports "1,2,5-7" style ranges.
      for (const part of raw.split(/[,،\s]+/).filter(Boolean)) {
        const m = part.match(/^(\d+)\s*[-–]\s*(\d+)$/);
        if (m) {
          const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
          if (a <= b && b - a <= 300) for (let k = a; k <= b; k++) numbers.push(k);
        } else if (/^\d+$/.test(part)) numbers.push(parseInt(part, 10));
      }
      numbers = Array.from(new Set(numbers)).sort((a, b) => a - b);
    }
    onChange([...value, { chapter: ch, numbers }]);
    setChapter("");
    setNums("");
  };
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-line/70 bg-bg/40 p-2.5">
        <label className="min-w-[150px] flex-1">
          <span className="mb-1 block text-[10px] font-bold text-muted">{l("اسم الباب / الفصل", "Chapter name")}</span>
          <input className="input h-9 rounded-xl px-2.5 py-1.5 text-xs" value={chapter} onChange={(e) => setChapter(e.target.value)} placeholder={l("مثال: باب النصيحة", "e.g. باب النصيحة")} />
        </label>
        <label className="w-36">
          <span className="mb-1 block text-[10px] font-bold text-muted">{l("الأرقام (فارغ = الباب كامل)", "Numbers (empty = whole chapter)")}</span>
          <input className="input h-9 rounded-xl px-2.5 py-1.5 text-xs" value={nums} onChange={(e) => setNums(e.target.value)} placeholder="1,2,5-7" />
        </label>
        <Button type="button" size="sm" variant="secondary" className="h-9" onClick={add} disabled={!chapter.trim()} icon={<Plus size={14} />}>{l("إضافة", "Add")}</Button>
      </div>
      {value.length === 0 ? (
        <p className="rounded-xl bg-surface2/60 px-3 py-2 text-[11px] text-muted">{l("أضف فصلاً واحداً على الأقل مع أرقام الأحاديث (أو اترك الأرقام فارغة ليشمل الباب كاملاً).", "Add at least one chapter with hadith numbers (or leave numbers empty for the whole chapter).")}</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((ref, i) => (
            <li key={i} className="inline-flex items-center gap-1.5 rounded-full border border-brand/35 bg-brand/10 py-1 pe-1.5 ps-3 text-xs font-semibold text-brand">
              {ref.chapter}{ref.numbers?.length ? `: ${compressNumbersClient(ref.numbers)}` : ` (${l("الباب كامل", "whole chapter")})`}
              <button type="button" onClick={() => onChange(value.filter((_, idx) => idx !== i))} className="rounded-full p-1 hover:bg-brand/20" aria-label={l("إزالة", "Remove")}><Trash2 size={12} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
