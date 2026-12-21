import React, { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, MapPin, Plus, UserRound, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { formatDualDate, num } from "../lib/format";
import { cn } from "./ui";

// ---------------------------------------------------------------------------
// Friendly recording-date input (year / month / day -> YYYY[-MM[-DD]])
// ---------------------------------------------------------------------------
const DATE_RE = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/;

function parseDateValue(value: string): { year: string; month: string; day: string } {
  const m = DATE_RE.exec((value || "").trim());
  if (!m) return { year: "", month: "", day: "" };
  return { year: m[1] || "", month: m[2] ? String(Number(m[2])) : "", day: m[3] ? String(Number(m[3])) : "" };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year || 2000, month, 0)).getUTCDate();
}

export function RecordingDateInput({
  value,
  onChange,
  locale: localeProp,
  disabled,
  compact,
}: {
  value: string;
  onChange: (value: string) => void;
  locale?: "ar" | "en";
  disabled?: boolean;
  compact?: boolean;
}) {
  const { locale: ctxLocale, l } = useI18n();
  const locale = localeProp || ctxLocale;
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [day, setDay] = useState("");
  const lastEmitted = useRef<string>("");

  useEffect(() => {
    if ((value || "") === lastEmitted.current) return;
    const p = parseDateValue(value || "");
    setYear(p.year);
    setMonth(p.month);
    setDay(p.day);
    lastEmitted.current = value || "";
  }, [value]);

  const emit = (y: string, mo: string, d: string) => {
    let out = "";
    if (/^\d{4}$/.test(y)) {
      out = y;
      if (mo) {
        const mm = String(Number(mo)).padStart(2, "0");
        out += `-${mm}`;
        if (d) out += `-${String(Number(d)).padStart(2, "0")}`;
      }
    }
    lastEmitted.current = out;
    onChange(out);
  };

  const monthNames = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en", { month: "long", timeZone: "UTC" });
    return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(Date.UTC(2024, i, 1))));
  }, [locale]);

  const yearValid = /^\d{4}$/.test(year);
  const maxDay = yearValid && month ? daysInMonth(Number(year), Number(month)) : 31;
  const preview = yearValid
    ? formatDualDate(
        {
          year: Number(year),
          month: month ? Number(month) : null,
          day: month && day ? Math.min(Number(day), maxDay) : null,
          precision: month && day ? "day" : month ? "month" : "year",
        },
        locale
      )
    : null;

  return (
    <div className="space-y-2">
      <div className={cn("grid gap-2", compact ? "grid-cols-[110px_1fr_1fr]" : "grid-cols-[1.1fr_1fr_1fr] sm:grid-cols-[130px_1fr_1fr]")}>
        <input
          type="text"
          inputMode="numeric"
          dir="ltr"
          className="input text-center font-semibold"
          value={year}
          disabled={disabled}
          onChange={(e) => {
            const y = e.target.value.replace(/[^\d]/g, "").slice(0, 4);
            setYear(y);
            emit(y, month, day);
          }}
          placeholder={l("السنة", "Year")}
          aria-label={l("سنة التسجيل", "Recording year")}
          maxLength={4}
        />
        <select
          className="input px-2"
          value={month}
          disabled={disabled || !yearValid}
          onChange={(e) => {
            const mo = e.target.value;
            let d = day;
            if (mo && d && Number(d) > daysInMonth(Number(year), Number(mo))) d = String(daysInMonth(Number(year), Number(mo)));
            setMonth(mo);
            if (!mo) d = "";
            setDay(d);
            emit(year, mo, d);
          }}
          aria-label={l("شهر التسجيل (اختياري)", "Recording month (optional)")}
        >
          <option value="">{l("الشهر (اختياري)", "Month (optional)")}</option>
          {monthNames.map((name, i) => (
            <option key={i} value={String(i + 1)}>{name}</option>
          ))}
        </select>
        <select
          className="input px-2"
          value={day}
          disabled={disabled || !yearValid || !month}
          onChange={(e) => {
            const d = e.target.value;
            setDay(d);
            emit(year, month, d);
          }}
          aria-label={l("يوم التسجيل (اختياري)", "Recording day (optional)")}
        >
          <option value="">{l("اليوم (اختياري)", "Day (optional)")}</option>
          {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
            <option key={d} value={String(d)}>{num(d, locale)}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-5 text-muted">
        <span className="inline-flex items-center gap-1.5">
          <CalendarDays size={13} className="text-gold" />
          {preview && (preview.gregorian || preview.hijri) ? (
            <span>{l("الموافق: ", "Date: ")}{preview.gregorian}{preview.hijri ? ` • ${preview.hijri}` : ""}</span>
          ) : (
            <span>{l("أدخل السنة أولاً، ثم اختر الشهر واليوم إن رغبت. اتركه فارغاً إن كان التاريخ غير معروف.", "Enter the year first, then pick month and day if known. Leave empty if unknown.")}</span>
          )}
        </span>
        {(year || month || day) && !disabled && (
          <button
            type="button"
            className="text-[11px] font-semibold text-muted underline-offset-4 hover:text-danger hover:underline"
            onClick={() => {
              setYear("");
              setMonth("");
              setDay("");
              lastEmitted.current = "";
              onChange("");
            }}
          >
            {l("مسح التاريخ", "Clear date")}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared suggestion dropdown
// ---------------------------------------------------------------------------
function SuggestionList({ open, children }: { open: boolean; children: React.ReactNode }) {
  if (!open) return null;
  return (
    <div className="absolute inset-x-0 top-[calc(100%+6px)] z-30 max-h-56 overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 shadow-lift">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Performers input: choose existing names or type new names freely (ordered)
// ---------------------------------------------------------------------------
export type PerformerOption = { id?: string; name_ar: string; name_en?: string; role_label_ar?: string; role_label_en?: string };

export function PerformersInput({
  value,
  onChange,
  options,
  disabled,
  max = 20,
  placeholder,
}: {
  value: string[];
  onChange: (names: string[]) => void;
  options: PerformerOption[];
  disabled?: boolean;
  max?: number;
  placeholder?: string;
}) {
  const { locale, l } = useI18n();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const keyOf = (s: string) => s.trim().toLowerCase();
  const selectedKeys = useMemo(() => new Set(value.map(keyOf)), [value]);
  const labelOf = (o: PerformerOption) => (locale === "ar" ? o.name_ar : o.name_en || o.name_ar);
  const displayFor = (name: string) => {
    const found = options.find((o) => keyOf(o.name_ar) === keyOf(name) || (o.name_en && keyOf(o.name_en) === keyOf(name)));
    return found ? labelOf(found) : name;
  };

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options
      .filter((o) => !selectedKeys.has(keyOf(o.name_ar)))
      .filter((o) => !q || `${o.name_ar} ${o.name_en || ""}`.toLowerCase().includes(q))
      .slice(0, q ? 8 : 6);
  }, [options, query, selectedKeys]);

  const addNames = (raw: string) => {
    const parts = raw.split(/[,،\n]/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    for (const part of parts) {
      const existing = options.find((o) => keyOf(o.name_ar) === keyOf(part) || (o.name_en && keyOf(o.name_en) === keyOf(part)));
      const matchedName = existing ? existing.name_ar : part;
      if (!next.some((n) => keyOf(n) === keyOf(matchedName))) next.push(matchedName);
      if (next.length >= max) break;
    }
    onChange(next);
    setQuery("");
  };

  return (
    <div>
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((name, i) => (
            <span key={`${name}-${i}`} className="inline-flex items-center gap-1.5 rounded-full bg-brand/12 py-1 pe-1.5 ps-2.5 text-xs font-semibold text-brand">
              <span className="grid h-4 w-4 place-items-center rounded-full bg-brand/15 text-[10px] font-bold">{num(i + 1, locale)}</span>
              <span className="max-w-[220px] truncate" title={name}>{displayFor(name)}</span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => onChange(value.filter((_, idx) => idx !== i))}
                  className="rounded-full p-0.5 transition hover:bg-brand/20"
                  aria-label={l("إزالة المؤدي", "Remove performer")}
                  title={l("إزالة", "Remove")}
                >
                  <X size={11} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <UserRound size={15} className="pointer-events-none absolute start-3.5 top-[19px] -translate-y-1/2 text-gold" />
        <input
          className="input ps-9"
          value={query}
          disabled={disabled}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "," || e.key === "،") {
              e.preventDefault();
              addNames(query);
              setOpen(false);
            } else if (e.key === "Backspace" && !query && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (/[,،\n]/.test(text)) {
              e.preventDefault();
              addNames(text);
            }
          }}
          placeholder={placeholder || l("اكتب اسم المؤدي أو اختر من القائمة ثم اضغط Enter…", "Type a performer name or pick a suggestion, then press Enter…")}
          aria-label={l("المؤدون", "Performers")}
        />
        <SuggestionList open={open && !disabled && (suggestions.length > 0 || (!!query.trim() && !selectedKeys.has(keyOf(query))))}>
          {!!query.trim() && !selectedKeys.has(keyOf(query)) && !options.some((o) => keyOf(o.name_ar) === keyOf(query) || (o.name_en && keyOf(o.name_en) === keyOf(query))) && (
            <button
              type="button"
              className="flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-start text-xs text-brand transition hover:bg-surface2"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addNames(query)}
            >
              <Plus size={14} className="mt-0.5 shrink-0" />
              <span>
                <span className="font-bold">{l("إضافة اسم جديد: ", "Add new name: ")}</span>
                <span className="font-semibold">{query.trim()}</span>
              </span>
            </button>
          )}
          {suggestions.map((o) => (
            <button
              key={o.id || o.name_ar}
              type="button"
              className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-xs transition hover:bg-surface2"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addNames(o.name_ar)}
            >
              <span className="min-w-0">
                <span className="block truncate font-semibold">{labelOf(o)}</span>
                {(locale === "ar" ? o.role_label_ar : o.role_label_en) && <span className="block truncate text-[10px] text-muted">{locale === "ar" ? o.role_label_ar : o.role_label_en}</span>}
              </span>
              <Check size={13} className="shrink-0 text-muted" />
            </button>
          ))}
          {!suggestions.length && !(!!query.trim() && !selectedKeys.has(keyOf(query))) && (
            <div className="px-2.5 py-2 text-[11px] text-muted">{l("لا اقتراحات مطابقة — اكتب الاسم واضغط Enter لإضافته.", "No matching suggestions — type a name and press Enter to add it.")}</div>
          )}
        </SuggestionList>
      </div>
      <p className="mt-1.5 text-[11px] leading-5 text-muted">{l("اختر من القائمة أو اكتب اسماً جديداً ثم اضغط Enter. يمكنك إضافة أكثر من مؤدٍ بالترتيب.", "Pick from the list or type a new name and press Enter. Add multiple performers in order.")}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recording place input: pick an existing place or type a new one
// ---------------------------------------------------------------------------
export type PlaceOption = { id?: string; name_ar: string; display_ar?: string; display_en?: string; city_ar?: string; city_en?: string };

export function PlaceInput({
  value,
  onChange,
  options,
  disabled,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  options: PlaceOption[];
  disabled?: boolean;
  placeholder?: string;
}) {
  const { locale, l } = useI18n();
  const [open, setOpen] = useState(false);
  const labelOf = (p: PlaceOption) => (locale === "ar" ? p.display_ar || p.name_ar : p.display_en || p.name_ar);
  const trimmed = value.trim();
  const matchedExact = options.some((p) => labelOf(p).trim().toLowerCase() === trimmed.toLowerCase() || p.name_ar.trim().toLowerCase() === trimmed.toLowerCase());
  const suggestions = useMemo(() => {
    const q = trimmed.toLowerCase();
    return options
      .filter((p) => !q || `${p.name_ar} ${p.display_ar || ""} ${p.display_en || ""} ${p.city_ar || ""} ${p.city_en || ""}`.toLowerCase().includes(q))
      .slice(0, q ? 8 : 6);
  }, [options, trimmed]);
  const showAdd = !!trimmed && !matchedExact;
  const showList = open && !disabled && !matchedExact && (suggestions.length > 0 || showAdd);
  return (
    <div>
      <div className="relative">
        <MapPin size={15} className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-gold" />
        <input
          className="input pe-9 ps-9"
          value={value}
          disabled={disabled}
          onChange={(e) => { onChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setOpen(false);
              (e.currentTarget as HTMLInputElement).blur();
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={placeholder || l("اكتب اسم مكان التسجيل أو اختر من القائمة…", "Type the recording place or choose from the list…")}
          aria-label={l("مكان التسجيل", "Recording place")}
        />
        {value && !disabled && (
          <button
            type="button"
            onClick={() => { onChange(""); setOpen(false); }}
            className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-surface2 hover:text-ink"
            aria-label={l("مسح المكان", "Clear place")}
            title={l("مسح", "Clear")}
          >
            <X size={13} />
          </button>
        )}
        <SuggestionList open={showList}>
          {showAdd && (
            <button
              type="button"
              className="flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-start text-xs text-brand transition hover:bg-surface2"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(trimmed); setOpen(false); }}
            >
              <Plus size={14} className="mt-0.5 shrink-0" />
              <span>
                <span className="font-bold">{l("إضافة مكان جديد: ", "Add new place: ")}</span>
                <span className="font-semibold">{trimmed}</span>
                <span className="mt-0.5 block text-[10px] font-normal text-muted">
                  {l("سيُضاف دون إحداثيات حتى يكتمل من لوحة الفريق.", "Added without coordinates until completed by staff.")}
                </span>
              </span>
            </button>
          )}
          {suggestions.map((p) => (
            <button
              key={p.id || p.name_ar}
              type="button"
              className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-xs transition hover:bg-surface2"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(labelOf(p)); setOpen(false); }}
            >
              <span className="min-w-0">
                <span className="block truncate font-semibold">{labelOf(p)}</span>
                {(p.city_ar || p.city_en) && (
                  <span className="block truncate text-[10px] text-muted">{locale === "ar" ? p.city_ar : p.city_en || p.city_ar}</span>
                )}
              </span>
              <Check size={13} className="shrink-0 text-muted" />
            </button>
          ))}
        </SuggestionList>
      </div>
      {!disabled && (
        <p className="mt-1.5 text-[11px] leading-5 text-muted">
          {matchedExact
            ? l("مكان موجود في القائمة — يمكنك تعديل النص لكتابة مكان جديد.", "Existing place selected — edit the text to enter a new place.")
            : l("اختر مكاناً من القائمة أو اكتب اسماً جديداً ثم اضغط Enter أو «إضافة مكان جديد»؛ سيُضاف المكان الجديد دون إحداثيات حتى يكتمل من لوحة الفريق.", "Pick a place from the list or type a new name then press Enter or “Add new place”; new places are added without coordinates until completed by staff.")}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tags input: type + Enter/comma, removable chips, suggestions
// ---------------------------------------------------------------------------
export function TagsInput({
  value,
  onChange,
  suggestions = [],
  disabled,
  max = 20,
  placeholder,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  disabled?: boolean;
  max?: number;
  placeholder?: string;
}) {
  const { l } = useI18n();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const keyOf = (s: string) => s.trim().toLowerCase();
  const selected = useMemo(() => new Set(value.map(keyOf)), [value]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return suggestions
      .filter((s) => !selected.has(keyOf(s)))
      .filter((s) => !q || s.toLowerCase().includes(q))
      .slice(0, q ? 8 : 6);
  }, [suggestions, query, selected]);

  const addTags = (raw: string) => {
    const parts = raw.split(/[,،\n]/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    for (const part of parts) {
      const tag = part.slice(0, 40);
      if (!next.some((x) => keyOf(x) === keyOf(tag))) next.push(tag);
      if (next.length >= max) break;
    }
    onChange(next);
    setQuery("");
  };

  return (
    <div>
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((tg) => (
            <span key={tg} className="inline-flex items-center gap-1 rounded-full border border-gold/30 bg-gold/10 py-1 pe-1.5 ps-2.5 text-xs font-semibold text-gold">
              <span>#{tg}</span>
              {!disabled && (
                <button
                  type="button"
                  onClick={() => onChange(value.filter((x) => x !== tg))}
                  className="rounded-full p-0.5 transition hover:bg-gold/20"
                  aria-label={l("إزالة الوسم", "Remove tag")}
                  title={l("إزالة", "Remove")}
                >
                  <X size={11} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <input
          className="input"
          value={query}
          disabled={disabled}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "," || e.key === "،") {
              e.preventDefault();
              addTags(query);
              setOpen(false);
            } else if (e.key === "Backspace" && !query && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (/[,،\n]/.test(text)) {
              e.preventDefault();
              addTags(text);
            }
          }}
          placeholder={placeholder || l("اكتب وسماً ثم اضغط Enter أو الفاصلة لإضافته…", "Type a tag then press Enter or comma to add…")}
          aria-label={l("الوسوم المخصصة", "Custom tags")}
          maxLength={40}
        />
        <SuggestionList open={open && !disabled && (filtered.length > 0 || !!query.trim())}>
          {!!query.trim() && !selected.has(keyOf(query)) && (
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-start text-xs text-gold transition hover:bg-surface2"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addTags(query)}
            >
              <Plus size={13} /> {l("إضافة وسم: ", "Add tag: ")}#{query.trim().slice(0, 40)}
            </button>
          )}
          {filtered.map((s) => (
            <button
              key={s}
              type="button"
              className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-start text-xs transition hover:bg-surface2"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addTags(s)}
            >
              <span className="truncate">#{s}</span>
              <Check size={13} className="shrink-0 text-muted" />
            </button>
          ))}
          {!filtered.length && !query.trim() && (
            <div className="px-2.5 py-2 text-[11px] text-muted">{l("اكتب وسماً جديداً ثم اضغط Enter لإضافته.", "Type a new tag and press Enter to add it.")}</div>
          )}
        </SuggestionList>
      </div>
      <p className="mt-1.5 text-[11px] leading-5 text-muted">{l("أضف الوسوم بالنقر أو بالضغط على Enter/الفاصلة، ويمكنك إزالة أي وسم بزر ×. حتى 20 وسماً.", "Add tags by clicking or pressing Enter/comma, and remove any with ×. Up to 20 tags.")}</p>
    </div>
  );
}
