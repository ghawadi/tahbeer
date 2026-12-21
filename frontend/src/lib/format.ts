import type { Locale } from "./api";

/** Convert any Arabic-Indic / Extended Arabic-Indic digits to Western 0-9. */
export function toWesternDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => {
    const code = d.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

export function padDigits(value: number, width: number, locale: Locale): string {
  void locale;
  return String(Math.max(0, Math.floor(value))).padStart(width, "0");
}

export function num(value: number | string | null | undefined, locale: Locale): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "0";
  try {
    const formatted = new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US").format(Number(value));
    return toWesternDigits(formatted);
  } catch {
    return toWesternDigits(String(value));
  }
}

export function compactNum(value: number, locale: Locale): string {
  try {
    const formatted = new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
    return toWesternDigits(formatted);
  } catch {
    return num(value, locale);
  }
}

// Correct Arabic counted-noun agreement:
// 0 → plural, 1 → singular phrase, 2 → dual phrase, 3–10 → plural genitive,
// 11–99 → singular accusative, 100+ → singular genitive.
type CountForms = { one: string; two: string; few: string; many: string; hundred: string; enOne: string; enOther: string };
const COUNT_FORMS: Record<string, CountForms> = {
  recording: { one: "تسجيل واحد", two: "تسجيلان", few: "تسجيلات", many: "تسجيلاً", hundred: "تسجيل", enOne: "recording", enOther: "recordings" },
  segment: { one: "مقطع واحد", two: "مقطعان", few: "مقاطع", many: "مقطعاً", hundred: "مقطع", enOne: "segment", enOther: "segments" },
  performer: { one: "مؤدٍ واحد", two: "مؤديان", few: "مؤدّين", many: "مؤدياً", hundred: "مؤدٍ", enOne: "performer", enOther: "performers" },
  place: { one: "مكان واحد", two: "مكانان", few: "أماكن", many: "مكاناً", hundred: "مكان", enOne: "place", enOther: "places" },
  surah: { one: "سورة واحدة", two: "سورتان", few: "سور", many: "سورة", hundred: "سورة", enOne: "surah", enOther: "surahs" },
  ayah: { one: "آية واحدة", two: "آيتان", few: "آيات", many: "آية", hundred: "آية", enOne: "ayah", enOther: "ayahs" },
  day: { one: "يوم واحد", two: "يومان", few: "أيام", many: "يوماً", hundred: "يوم", enOne: "day", enOther: "days" },
  hour: { one: "ساعة واحدة", two: "ساعتان", few: "ساعات", many: "ساعة", hundred: "ساعة", enOne: "hour", enOther: "hours" },
  minute: { one: "دقيقة واحدة", two: "دقيقتان", few: "دقائق", many: "دقيقة", hundred: "دقيقة", enOne: "minute", enOther: "minutes" },
  second: { one: "ثانية واحدة", two: "ثانيتان", few: "ثوانٍ", many: "ثانية", hundred: "ثانية", enOne: "second", enOther: "seconds" },
  file: { one: "ملف واحد", two: "ملفان", few: "ملفات", many: "ملفاً", hundred: "ملف", enOne: "file", enOther: "files" },
  playlist: { one: "قائمة تشغيل واحدة", two: "قائمتا تشغيل", few: "قوائم تشغيل", many: "قائمة تشغيل", hundred: "قائمة تشغيل", enOne: "playlist", enOther: "playlists" },
  user: { one: "مستخدم واحد", two: "مستخدمان", few: "مستخدمون", many: "مستخدماً", hundred: "مستخدم", enOne: "user", enOther: "users" },
  request: { one: "طلب واحد", two: "طلبان", few: "طلبات", many: "طلباً", hundred: "طلب", enOne: "request", enOther: "requests" },
  error: { one: "خطأ واحد", two: "خطآن", few: "أخطاء", many: "خطأً", hundred: "خطأ", enOne: "error", enOther: "errors" },
  genre: { one: "تصنيف واحد", two: "تصنيفان", few: "تصنيفات", many: "تصنيفاً", hundred: "تصنيف", enOne: "genre", enOther: "genres" },
  page: { one: "صفحة واحدة", two: "صفحتان", few: "صفحات", many: "صفحة", hundred: "صفحة", enOne: "page", enOther: "pages" },
  result: { one: "نتيجة واحدة", two: "نتيجتان", few: "نتائج", many: "نتيجة", hundred: "نتيجة", enOne: "result", enOther: "results" },
  item: { one: "عنصر واحد", two: "عنصران", few: "عناصر", many: "عنصراً", hundred: "عنصر", enOne: "item", enOther: "items" },
  copy: { one: "نسخة واحدة", two: "نسختان", few: "نسخ", many: "نسخة", hundred: "نسخة", enOne: "copy", enOther: "copies" },
  entry: { one: "مدخل واحد", two: "مدخلان", few: "مدخلات", many: "مدخلاً", hundred: "مدخل", enOne: "entry", enOther: "entries" },
  hadith: { one: "حديث واحد", two: "حديثان", few: "أحاديث", many: "حديثاً", hundred: "حديث", enOne: "hadith", enOther: "hadiths" },
  play: { one: "مرة تشغيل واحدة", two: "مرتا تشغيل", few: "مرات تشغيل", many: "مرة تشغيل", hundred: "مرة تشغيل", enOne: "play", enOther: "plays" },
};

/** Arabic counted-noun phrase with Western digits, e.g. 5 مقاطع / 15 مقطعاً. */
export function arCount(n: number | null | undefined, key: string): string {
  const count = Math.max(0, Number(n) || 0);
  const f = COUNT_FORMS[key];
  const label = key;
  if (!f) return `${num(count, "ar")} ${label}`;
  if (count === 1) return f.one;
  if (count === 2) return f.two;
  const nText = num(count, "ar");
  if (count >= 3 && count <= 10) return `${nText} ${f.few}`;
  if (count >= 11 && count <= 99) return `${nText} ${f.many}`;
  if (count >= 100) return `${nText} ${f.hundred}`;
  return `${nText} ${f.few}`;
}

/** Localized counted-noun phrase: correct Arabic plural/agreement plus English plural. */
export function countPhrase(n: number | null | undefined, locale: Locale, key: string): string {
  const count = Math.max(0, Number(n) || 0);
  const f = COUNT_FORMS[key];
  if (!f) return `${num(count, locale)} ${key}`;
  if (locale === "ar") return arCount(count, key);
  return `${num(count, "en")} ${count === 1 ? f.enOne : f.enOther}`;
}

export function formatDuration(totalSeconds: number | null | undefined, locale: Locale = "ar", forceHours = false): string {
  void locale;
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 || forceHours ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function formatDurationWords(totalSeconds: number | null | undefined, locale: Locale = "ar"): string {
  const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (locale === "ar") {
    if (h > 0) return `${arCount(h, "hour")} و${arCount(m, "minute")}`;
    if (m > 0) return arCount(m, "minute");
    return arCount(s, "second");
  }
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m} min`;
  return `${s}s`;
}

export function formatBytes(bytes: number | null | undefined, locale: Locale = "ar"): string {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${num(b, locale)} ${locale === "ar" ? "بايت" : "B"}`;
  if (b < 1024 * 1024) return `${num((b / 1024).toFixed(1), locale)} ${locale === "ar" ? "ك.ب" : "KB"}`;
  if (b < 1024 * 1024 * 1024) return `${num((b / 1024 / 1024).toFixed(1), locale)} ${locale === "ar" ? "م.ب" : "MB"}`;
  return `${num((b / 1024 / 1024 / 1024).toFixed(2), locale)} ${locale === "ar" ? "ج.ب" : "GB"}`;
}

function safeDate(year: number, monthIndex: number, day: number): Date | null {
  const d = new Date(Date.UTC(year, monthIndex, day));
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

function fmtCal(date: Date, locale: Locale, calendar: "gregory" | "islamic-umalqura", opts: Intl.DateTimeFormatOptions): string {
  const tag = locale === "ar" ? `ar-SA-u-ca-${calendar}-nu-latn` : `en-US-u-ca-${calendar}`;
  try {
    return toWesternDigits(new Intl.DateTimeFormat(tag, { ...opts, timeZone: "UTC" }).format(date));
  } catch {
    return toWesternDigits(new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en", { ...opts, timeZone: "UTC" }).format(date));
  }
}

export function formatDualDate(recording: { year?: number | null; month?: number | null; day?: number | null; precision?: string } | null | undefined, locale: Locale): { gregorian: string; hijri: string; long: string } {
  if (!recording || !recording.year) return { gregorian: "", hijri: "", long: "" };
  const y = Number(recording.year);
  const mo = recording.month ? Number(recording.month) : null;
  const d = recording.day ? Number(recording.day) : null;
  if (d && mo) {
    const date = safeDate(y, mo - 1, d);
    if (!date) return { gregorian: String(y), hijri: "", long: String(y) };
    const opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "long", day: "numeric" };
    const g = fmtCal(date, locale, "gregory", opts);
    const h = fmtCal(date, locale, "islamic-umalqura", opts);
    return { gregorian: g, hijri: h, long: `${g} • ${h}` };
  }
  if (mo) {
    const date = safeDate(y, mo - 1, 15);
    if (!date) return { gregorian: String(y), hijri: "", long: String(y) };
    const opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "long" };
    const g = fmtCal(date, locale, "gregory", opts);
    const h = fmtCal(date, locale, "islamic-umalqura", opts);
    return { gregorian: g, hijri: h, long: `${g} • ${h}` };
  }
  // Year-only precision: Gregorian year and the Umm al-Qura year(s) it spans.
  const start = safeDate(y, 0, 1);
  const end = safeDate(y, 11, 31);
  if (!start || !end) return { gregorian: String(y), hijri: "", long: String(y) };
  const g = fmtCal(start, locale, "gregory", { year: "numeric" });
  const h1 = fmtCal(start, locale, "islamic-umalqura", { year: "numeric" });
  const h2 = fmtCal(end, locale, "islamic-umalqura", { year: "numeric" });
  const h = h1 === h2 ? h1 : `${h1} – ${h2}`;
  return { gregorian: g, hijri: h, long: `${g} • ${h}` };
}

export function formatDateTime(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return toWesternDigits(new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(d));
  } catch {
    return toWesternDigits(d.toLocaleString(locale === "ar" ? "ar-SA-u-nu-latn" : "en-GB"));
  }
}

export function formatDate(iso: string | null | undefined, locale: Locale, opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" }): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return toWesternDigits(new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", opts).format(d));
  } catch {
    return toWesternDigits(d.toLocaleDateString(locale === "ar" ? "ar-SA-u-nu-latn" : "en-GB", opts));
  }
}

export function hijriToday(locale: Locale): string {
  const d = new Date();
  return fmtCal(d, locale, "islamic-umalqura", { year: "numeric", month: "long", day: "numeric" });
}

export function timeAgo(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = (d.getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  let unit: Intl.RelativeTimeFormatUnit = "second";
  let val = diff;
  if (abs >= 86400 * 30) {
    unit = "month";
    val = diff / (86400 * 30);
  } else if (abs >= 86400 * 7) {
    unit = "week";
    val = diff / (86400 * 7);
  } else if (abs >= 86400) {
    unit = "day";
    val = diff / 86400;
  } else if (abs >= 3600) {
    unit = "hour";
    val = diff / 3600;
  } else if (abs >= 60) {
    unit = "minute";
    val = diff / 60;
  }
  try {
    return toWesternDigits(new Intl.RelativeTimeFormat(locale === "ar" ? "ar-u-nu-latn" : "en", { numeric: "auto" }).format(Math.round(val), unit));
  } catch {
    return formatDate(iso, locale);
  }
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function toDateInput(rec: any): string {
  if (!rec || !rec.year) return "";
  const y = String(rec.year).padStart(4, "0");
  if (rec.precision === "month" && rec.month) return `${y}-${String(rec.month).padStart(2, "0")}`;
  if (rec.precision === "day" && rec.month && rec.day) return `${y}-${String(rec.month).padStart(2, "0")}-${String(rec.day).padStart(2, "0")}`;
  return y;
}

export function initials(name: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "ت";
  return parts.slice(0, 2).map((p) => p[0]).join("");
}

export function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
