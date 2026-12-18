import React, { createContext, useCallback, useContext, useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Locale } from "./api";

const D: Record<string, [string, string]> = {
  home: ["الرئيسية", "Home"],
  browse: ["استكشف", "Browse"],
  map: ["الخريطة", "Map"],
  timeline: ["الخط الزمني", "Timeline"],
  mushaf: ["المصحف", "Mushaf"],
  hadith: ["الأحاديث", "Hadith"],
  performers: ["المؤدون", "Performers"],
  verify: ["التحقق", "Verify"],
  upload: ["ارفع تسجيلاً", "Upload"],
  my_uploads: ["مرفوعاتي", "My uploads"],
  feedback: ["الملاحظات", "Feedback"],
  corrections: ["التصحيحات", "Corrections"],
  library: ["مكتبتي", "My Library"],
  notifications: ["الإشعارات", "Notifications"],
  settings: ["الإعدادات", "Settings"],
  login: ["تسجيل الدخول", "Sign in"],
  register: ["إنشاء حساب", "Create account"],
  logout: ["تسجيل الخروج", "Sign out"],
  staff_console: ["لوحة الفريق", "Staff console"],
  search: ["بحث", "Search"],
  search_placeholder: ["ابحث عن تلاوة، منشد، مكان، سورة، مقام…", "Search recitations, performers, places, surahs, maqamat…"],
  search_hint: ["اكتب حرفين على الأقل للبحث", "Type at least two characters to search"],
  no_results: ["لا توجد نتائج مطابقة", "No matching results"],
  loading: ["جارٍ التحميل…", "Loading…"],
  retry: ["إعادة المحاولة", "Retry"],
  save: ["حفظ", "Save"],
  saving: ["جارٍ الحفظ…", "Saving…"],
  cancel: ["إلغاء", "Cancel"],
  close: ["إغلاق", "Close"],
  delete: ["حذف", "Delete"],
  edit: ["تعديل", "Edit"],
  confirm: ["تأكيد", "Confirm"],
  back: ["رجوع", "Back"],
  next: ["التالي", "Next"],
  previous: ["السابق", "Previous"],
  page: ["صفحة", "Page"],
  of: ["من", "of"],
  all: ["الكل", "All"],
  filters: ["عوامل التصفية", "Filters"],
  clear_all: ["مسح الكل", "Clear all"],
  apply: ["تطبيق", "Apply"],
  sort_by: ["ترتيب حسب", "Sort by"],
  results: ["نتيجة", "results"],
  play: ["تشغيل", "Play"],
  pause: ["إيقاف مؤقت", "Pause"],
  add_to_queue: ["أضف إلى قائمة الانتظار", "Add to queue"],
  favorite: ["المفضلة", "Favorite"],
  unfavorite: ["إزالة من المفضلة", "Remove favorite"],
  share: ["مشاركة", "Share"],
  download: ["تنزيل", "Download"],
  rate: ["قيّم", "Rate"],
  private_note: ["ملاحظة خاصة", "Private note"],
  sign_in_required: ["يلزم تسجيل الدخول", "Sign in required"],
  theme: ["المظهر", "Theme"],
  light: ["فاتح", "Light"],
  dark: ["داكن", "Dark"],
  system: ["حسب النظام", "System"],
  language: ["اللغة", "Language"],
  arabic: ["العربية", "Arabic"],
  english: ["الإنجليزية", "English"],
  empty_here: ["لا يوجد محتوى بعد", "Nothing here yet"],
  error_generic: ["حدث خطأ ما. حاول مرة أخرى.", "Something went wrong. Please try again."],
  see_all: ["عرض الكل", "See all"],
  latest: ["أحدث الإضافات", "Latest releases"],
  trending: ["الأكثر رواجاً", "Trending now"],
  top_performers: ["أبرز المؤدين", "Top performers"],
  editors_picks: ["اختيارات المحررين", "Editors' picks"],
  for_you: ["مقترح لك", "Recommended for you"],
  now_playing: ["يُشغَّل الآن", "Now playing"],
  up_next: ["التالي", "Up next"],
  queue: ["قائمة الانتظار", "Queue"],
  suggested_next: ["المقترح التالي", "Suggested next"],
  lyrics: ["الكلمات المتزامنة", "Synchronized lyrics"],
  no_lyrics: ["لا توجد كلمات معتمدة لهذا التسجيل بعد", "No approved synchronized lyrics for this recording yet"],
  expanded_player: ["المشغّل الموسّع", "Expanded player"],
  collapse: ["تصغير المشغّل", "Collapse player"],
  expand: ["تكبير المشغّل", "Expand player"],
  shuffle: ["عشوائي", "Shuffle"],
  repeat: ["التكرار", "Repeat"],
  speed: ["السرعة", "Speed"],
  volume: ["مستوى الصوت", "Volume"],
  mute: ["كتم", "Mute"],
  unmute: ["إلغاء الكتم", "Unmute"],
  verified_authentic: ["أصلي من تحبير", "Authentic Tahbeer file"],
  role_staff: ["فريق المراجعة", "Review staff"],
  admin: ["مدير", "Admin"],
  reviewer: ["مراجع", "Reviewer"],
  listener: ["مستمع", "Listener"],
  dashboard: ["لوحة المعلومات", "Dashboard"],
  review_uploads: ["مراجعة المرفوعات", "Upload review"],
  tracks: ["التسجيلات", "Tracks"],
  lyrics_review: ["مراجعة الكلمات", "Lyrics review"],
  add_tracks: ["إضافة تسجيلات", "Add tracks"],
  users: ["المستخدمون", "Users"],
  analytics: ["التحليلات", "Analytics"],
  errors: ["الأخطاء", "Errors"],
  audit: ["سجل التدقيق", "Audit trail"],
  recommendations: ["التوصيات", "Recommendations"],
  sections: ["الأقسام المنسّقة", "Curated sections"],
  taxonomy: ["شجرة التصنيفات", "Genre taxonomy"],
  places_admin: ["أماكن التسجيل", "Recording places"],
  hadith_admin: ["مراجع الحديث", "Hadith corpora"],
  system_settings: ["إعدادات النظام", "System settings"],
  dirty: ["تغييرات غير محفوظة", "Unsaved changes"],
  saved: ["تم الحفظ", "Saved"],
  required: ["مطلوب", "Required"],
  optional: ["اختياري", "Optional"],
  yes: ["نعم", "Yes"],
  no: ["لا", "No"],
  today: ["اليوم", "Today"],
};

type I18nValue = {
  locale: Locale;
  dir: "rtl" | "ltr";
  isRTL: boolean;
  t: (key: string, vars?: Record<string, string | number>) => string;
  l: (ar: string, en: string) => string;
  lf: <T extends Record<string, any>>(obj: T | null | undefined, field: string, fallback?: string) => string;
  to: (path: string) => string;
  switchLocale: (loc: Locale) => void;
  otherLocale: Locale;
  switchHref: string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const seg = location.pathname.split("/")[1];
  const locale: Locale = seg === "en" ? "en" : "ar";
  const dir: "rtl" | "ltr" = locale === "ar" ? "rtl" : "ltr";

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    try {
      localStorage.setItem("tb-locale", locale);
    } catch {
      /* ignore */
    }
  }, [locale, dir]);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const entry = D[key];
      let s = entry ? (locale === "ar" ? entry[0] : entry[1]) : key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
      }
      return s;
    },
    [locale]
  );
  const l = useCallback((ar: string, en: string) => (locale === "ar" ? ar : en), [locale]);
  const lf = useCallback(
    <T extends Record<string, any>>(obj: T | null | undefined, field: string, fallback = "") => {
      if (!obj) return fallback;
      const base = field.replace(/_(ar|en)$/, "");
      const val = locale === "ar" ? obj[`${base}_ar`] ?? obj[`${field}_ar`] ?? obj[`${base}_en`] : obj[`${base}_en`] ?? obj[`${base}_ar`] ?? obj[`${field}_en`];
      return val || fallback;
    },
    [locale]
  );
  const to = useCallback((path: string) => {
    if (!path) return `/${locale}`;
    if (path.startsWith("http") || path.startsWith("#")) return path;
    if (path === `/${locale}` || path.startsWith(`/${locale}/`)) return path;
    return `/${locale}${path.startsWith("/") ? path : `/${path}`}`;
  }, [locale]);

  const basePath = (() => {
    const p = location.pathname.replace(/^\/(ar|en)(?=\/|$)/, "") || "/";
    return p || "/";
  })();
  const otherLocale: Locale = locale === "ar" ? "en" : "ar";
  const switchHref = `/${otherLocale}${basePath === "/" ? "" : basePath}${location.search}`;
  const switchLocale = useCallback(
    (loc: Locale) => {
      navigate(`/${loc}${basePath === "/" ? "" : basePath}${location.search}`);
    },
    [navigate, basePath, location.search]
  );

  const value = useMemo<I18nValue>(() => ({ locale, dir, isRTL: dir === "rtl", t, l, lf, to, switchLocale, otherLocale, switchHref }), [locale, dir, t, l, lf, to, switchLocale, otherLocale, switchHref]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside I18nProvider");
  return ctx;
}

export function localizedName(obj: any, locale: Locale, fallback = ""): string {
  if (!obj) return fallback;
  return (locale === "ar" ? obj.name_ar : obj.name_en || obj.name_ar) || fallback;
}
