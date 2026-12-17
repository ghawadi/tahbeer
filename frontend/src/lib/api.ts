export type Locale = "ar" | "en";

export type Track = {
  id: string;
  slug: string;
  title: string;
  genre?: { id: string; name_ar: string; name_en: string; path_ar?: string; path_en?: string } | null;
  audio_type?: { id: string; name_ar: string; name_en: string } | null;
  performers: { id: string; name_ar: string; name_en: string; role_label_ar: string; role_label_en: string }[];
  place?: any | null;
  location_category?: { id: string; name_ar: string; name_en: string } | null;
  maqamat: string[];
  lyricists: string[];
  subtitle_ref: string;
  riwaya_or_conductor: string;
  riwaya?: { id: string; name_ar: string; edition?: string } | null;
  hadith_book?: string | null;
  quran_refs?: { surah: number; ayahs: number[] }[];
  hadith_refs?: { chapter: string; numbers?: number[] }[];
  recording?: { year: number | null; month: number | null; day: number | null; precision: string; date: string };
  version: number;
  status: string;
  duration_sec: number;
  play_count: number;
  trending_score?: number | null;
  artwork_url?: string | null;
  has_artwork?: boolean;
  waveform_url?: string | null;
  hls_url?: string | null;
  stream_url?: string | null;
  has_lyrics?: boolean;
  lyrics_status?: string | null;
  lyrics?: { status: string; segments: LyricSegment[]; confidence?: number | null } | null;
  tags?: string[];
  published_at?: string | null;
  upload_date?: string | null;
  created_at?: string;
  updated_at?: string;
  location_link?: string;
  viewer?: ViewerState | null;
  recommendation?: { source: string; explanation_ar: string; explanation_en: string; score?: number };
  [key: string]: any;
};

export type LyricSegment = {
  id?: number;
  idx?: number;
  start_ms: number;
  end_ms: number;
  text: string;
  surah?: number | null;
  ayah?: number | null;
  chapter?: string | null;
  hadith_number?: number | null;
  confidence?: number | null;
  source?: string | null;
};

export type ViewerState = {
  rating: number | null;
  comment: string | null;
  is_favorite: boolean;
  playlist_ids: string[];
};

export type User = {
  id: string;
  email: string;
  name: string;
  role: "REGISTERED" | "REVIEWER" | "ADMIN";
  locale: Locale;
  theme: "light" | "dark" | "system";
  playback_speed: number;
  phone?: string | null;
  notify_inapp: boolean;
  notify_email: boolean;
  notify_sms: boolean;
  email_verified: boolean;
  is_staff?: boolean;
  created_at?: string;
};

export class ApiError extends Error {
  status: number;
  code: string;
  payload: any;
  constructor(message: string, status = 0, code = "error", payload: any = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function qs(params: Record<string, any>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === "" || v === false) continue;
    if (Array.isArray(v)) {
      if (!v.length) continue;
      sp.set(k, v.join(","));
    } else if (v === true) {
      sp.set(k, "1");
    } else {
      sp.set(k, String(v));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<T> {
  const { method = "GET", body, signal, headers = {} } = opts;
  const init: RequestInit = { method, credentials: "include", signal, headers: { ...headers } };
  if (body !== undefined && body !== null) {
    if (body instanceof FormData) {
      init.body = body;
    } else {
      (init.headers as Record<string, string>)["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (e: any) {
    if (e?.name === "AbortError") throw e;
    throw new ApiError("Network error", 0, "network_error");
  }
  const ct = res.headers.get("content-type") || "";
  let data: any = null;
  if (ct.includes("application/json")) {
    data = await res.json().catch(() => null);
  } else {
    const text = await res.text().catch(() => "");
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const errObj = data?.error && typeof data.error === "object" ? data.error : data && typeof data === "object" ? data : {};
    const message = errObj.message || (typeof data === "string" && data ? data : "") || `HTTP ${res.status}`;
    throw new ApiError(message, res.status, errObj.code || "http_error", data);
  }
  return data as T;
}

export const get = <T = any>(path: string, signal?: AbortSignal) => api<T>(path, { signal });
export const post = <T = any>(path: string, body: any = {}) => api<T>(path, { method: "POST", body });
export const put = <T = any>(path: string, body: any = {}) => api<T>(path, { method: "PUT", body });
export const patch = <T = any>(path: string, body: any = {}) => api<T>(path, { method: "PATCH", body });
export const del = <T = any>(path: string, body?: any) => api<T>(path, { method: "DELETE", body });

export function uploadWithProgress<T = any>(url: string, form: FormData, onProgress?: (percent: number) => void, method = "POST"): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) onProgress(Math.round((ev.loaded / ev.total) * 100));
    };
    xhr.onerror = () => reject(new ApiError("Network error during upload", 0, "network_error"));
    xhr.onload = () => {
      let data: any = null;
      try {
        data = JSON.parse(xhr.responseText || "null");
      } catch {
        data = xhr.responseText;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const errObj = data?.error && typeof data.error === "object" ? data.error : data && typeof data === "object" ? data : {};
        reject(new ApiError(errObj.message || `HTTP ${xhr.status}`, xhr.status, errObj.code || "http_error", data));
      }
    };
    xhr.send(form);
  });
}

export function localePath(locale: Locale, path: string): string {
  if (!path) return `/${locale}`;
  if (path.startsWith("http")) return path;
  if (path.startsWith(`/${locale}/`) || path === `/${locale}`) return path;
  return `/${locale}${path.startsWith("/") ? path : `/${path}`}`;
}

export function errText(e: any, locale: Locale): string {
  if (e instanceof ApiError) {
    if (e.code === "network_error") return locale === "ar" ? "تعذر الاتصال بالخادم. تحقق من الشبكة وحاول مجدداً." : "Could not reach the server. Check your connection and try again.";
    return e.message;
  }
  return e?.message || (locale === "ar" ? "حدث خطأ غير متوقع." : "Something went wrong.");
}
