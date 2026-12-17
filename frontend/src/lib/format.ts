import type { Locale } from "./api";

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

export function toArabicDigits(text: string): string {
  return text.replace(/\d/g, (d) => AR_DIGITS[Number(d)]);
}

export function padDigits(value: number, width: number, locale: Locale): string {
  const raw = String(Math.max(0, Math.floor(value))).padStart(width, "0");
  return locale === "ar" ? toArabicDigits(raw) : raw;
}

export function num(value: number | string | null | undefined, locale: Locale): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return locale === "ar" ? "٠" : "0";
  try {
    return new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-arab" : "en-US").format(Number(value));
  } catch {
    return locale === "ar" ? toArabicDigits(String(value)) : String(value);
  }
}

export function compactNum(value: number, locale: Locale): string {
  try {
    return new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-arab" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
  } catch {
    return num(value, locale);
  }
}

export function formatDuration(totalSeconds: number | null | undefined, locale: Locale = "ar", forceHours = false): string {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const raw = h > 0 || forceHours ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return locale === "ar" ? toArabicDigits(raw) : raw;
}

export function formatDurationWords(totalSeconds: number | null | undefined, locale: Locale = "ar"): string {
  const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (locale === "ar") {
    if (h > 0) return `${num(h, "ar")} س ${num(m, "ar")} د`;
    if (m > 0) return `${num(m, "ar")} دقيقة`;
    return `${num(s, "ar")} ثانية`;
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
  const tag = locale === "ar" ? `ar-SA-u-ca-${calendar}-nu-arab` : `en-US-u-ca-${calendar}`;
  try {
    return new Intl.DateTimeFormat(tag, { ...opts, timeZone: "UTC" }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { ...opts, timeZone: "UTC" }).format(date);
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
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-arab" : "en-GB", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function formatDate(iso: string | null | undefined, locale: Locale, opts: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" }): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-arab" : "en-GB", opts).format(d);
  } catch {
    return d.toLocaleDateString();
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
    return new Intl.RelativeTimeFormat(locale === "ar" ? "ar" : "en", { numeric: "auto" }).format(Math.round(val), unit);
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
