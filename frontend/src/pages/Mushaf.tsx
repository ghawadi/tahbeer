import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import DOMPurify from "dompurify";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Layers,
  List,
  Loader2,
  Mic2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { usePlayer } from "../context/PlayerContext";
import { errText, get, type Track } from "../lib/api";
import { formatDuration, num, countPhrase } from "../lib/format";
import { Badge, Button, Cover, EmptyState, Modal, Spinner, cn } from "../components/ui";

const VIEWBOX = "0 0 382.68 547.09";
const HAFS = "hafs-kfqc";

const pageDataCache = new Map<string, any>();
const svgCache = new Map<string, string>();
const polygonCache = new Map<string, any[]>();
const recCache = new Map<string, Track[]>();

function sanitizeSvg(raw: string): string {
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed", "image", "a", "use", "animate", "animateTransform", "set", "handler", "listener"],
    FORBID_ATTR: ["href", "xlink:href", "onload", "onclick", "onerror", "onmouseover", "onfocus", "formaction", "src"],
  });
}

async function loadPage(page: number, edition: string, signal?: AbortSignal) {
  const pdKey = `${edition}:${page}`;
  const svgKey = `${edition}:${page}`;
  const polyKey = `${edition}:${page}`;
  if (pageDataCache.has(pdKey) && svgCache.has(svgKey) && polygonCache.has(polyKey)) {
    return { data: pageDataCache.get(pdKey), svg: svgCache.get(svgKey)!, polygons: polygonCache.get(polyKey)! };
  }
  const [data, svgRes, polyRes] = await Promise.all([
    get(`/api/mushaf/page/${page}?riwaya=${encodeURIComponent(edition)}`, signal),
    fetch(data0Url(edition, page, "svg"), { signal }).then((r) => {
      if (!r.ok) throw new Error("svg_fetch_failed");
      return r.text();
    }),
    fetch(data0Url(edition, page, "json"), { signal }).then((r) => {
      if (!r.ok) throw new Error("polygon_fetch_failed");
      return r.json();
    }),
  ]);
  const clean = sanitizeSvg(svgRes);
  const polys = Array.isArray(polyRes) ? polyRes : [];
  pageDataCache.set(pdKey, data);
  svgCache.set(svgKey, clean);
  polygonCache.set(polyKey, polys);
  return { data, svg: clean, polygons: polys };
}

function data0Url(edition: string, page: number, kind: "svg" | "json") {
  const base = "https://cdn.quran.ws/svg/pages/v1.1.1";
  return `${base}/${edition}/${String(page).padStart(3, "0")}.${kind}`;
}

// quran.ws SVG pages >= 3 encode ayah polygons as SVG path data (M/L/Z, with
// multiple sub-paths per ayah); pages 1–2 use a plain "x,y x,y" point list.
// Normalise both shapes to path data for the transparent overlay <path>.
function polygonPathData(raw: unknown): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/[a-zA-Z]/.test(s)) return s;
  const nums = s.match(/-?\d+(?:\.\d+)?/g) || [];
  if (nums.length < 6) return "";
  let d = "";
  for (let i = 0; i + 1 < nums.length; i += 2) {
    d += `${i === 0 ? "M" : "L"} ${nums[i]} ${nums[i + 1]} `;
  }
  return `${d}Z`;
}

// ---------------------------------------------------------------------------
// Single mushaf page (vector artwork + clickable ayah polygons)
// ---------------------------------------------------------------------------
function MushafPageView({
  bundle,
  page,
  edition,
  selected,
  onSelectAyah,
  active,
  surahNames,
}: {
  bundle: { data: any; svg: string; polygons: any[] } | null;
  page: number;
  edition: string;
  selected: { surah: number; ayah: number } | null;
  onSelectAyah: (surah: number, ayah: number) => void;
  active: boolean;
  surahNames: Record<number, string>;
}) {
  const { locale, l } = useI18n();
  const viewBox = useMemo(() => {
    const m = /<svg[^>]*\bviewBox="([^"]+)"/i.exec(bundle?.svg || "");
    return m?.[1] || VIEWBOX;
  }, [bundle?.svg]);
  if (!bundle) {
    return (
      <div className="w-full">
        <div className="mushaf-frame flex items-center justify-center bg-[#fbf3df]">
          <div className="flex flex-col items-center gap-2 text-[#6e5b34]">
            <Loader2 size={26} className="animate-spin" />
            <span className="text-xs">{l("جارٍ تحميل الصفحة…", "Loading page…")}</span>
          </div>
        </div>
        <div className="mt-2 text-center text-xs text-muted">{l("صفحة", "Page")} {num(page, locale)}</div>
      </div>
    );
  }
  const surahTitle = (bundle.data.surahs_on_page || []).map((s: any) => s.name_ar).join(" • ");
  return (
    <div className="w-full">
      <div className={cn("mushaf-frame transition-shadow", active && "ring-2 ring-gold/70")}>
        <div className="absolute inset-0" dangerouslySetInnerHTML={{ __html: bundle.svg }} />
        <svg viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="absolute inset-0 h-full w-full" aria-label={`${l("صفحة المصحف", "Mushaf page")} ${page}`}>
          {bundle.polygons.map((p: any, i: number) => {
            const isSel = !!selected && selected.surah === Number(p.surahNumber) && selected.ayah === Number(p.ayahNumber);
            const sName = surahNames[Number(p.surahNumber)] || (bundle.data.surahs_on_page || []).find((s: any) => Number(s.number) === Number(p.surahNumber))?.name_ar || "";
            return (
              <path
                key={`${p.surahNumber}-${p.ayahNumber}-${i}`}
                d={polygonPathData(p.polygon)}
                className={cn("ayah-hotspot", isSel && "is-selected")}
                fillRule="evenodd"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectAyah(Number(p.surahNumber), Number(p.ayahNumber));
                }}
              >
                <title>{sName ? `${l("سورة", "Surah")} ${sName} • ${l("الآية", "Ayah")} ${num(Number(p.ayahNumber), locale)}` : l("آية", "Ayah")}</title>
              </path>
            );
          })}
        </svg>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted">
        <span className="line-clamp-1">{surahTitle}</span>
        <span className="shrink-0 rounded-full border border-gold/30 bg-gold/10 px-2.5 py-0.5 font-semibold text-gold">{l("صفحة", "Page")} {num(page, locale)}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recitation list in side panel
// ---------------------------------------------------------------------------
function RecitationRow({ track, startMs, queue, label, mode }: { track: Track; startMs?: number | null; queue: Track[]; label: string; mode: "ayah" | "surah" }) {
  const { locale, l, to } = useI18n();
  const { current, isPlaying, togglePlay, playTrack, playAt } = usePlayer();
  const isCurrent = current?.id === track.id;
  const hasTiming = typeof startMs === "number";
  const play = () => {
    if (isCurrent && !hasTiming) {
      togglePlay();
      return;
    }
    if (hasTiming && startMs! > 0) {
      // playAt seeks to the exact ayah time; clicking the current track also seeks there.
      playAt(track, startMs!, queue);
    } else if (hasTiming && startMs === 0) {
      playAt(track, 0, queue);
    } else {
      playTrack(track, { queue });
    }
  };
  return (
    <div className={cn("flex items-center gap-2.5 rounded-2xl border p-2.5 transition", isCurrent ? "border-gold/60 bg-gold/[0.07]" : "border-line/70 bg-surface hover:bg-surface2/70")}>
      <button type="button" onClick={play} className="relative shrink-0" aria-label={l("تشغيل التلاوة", "Play recitation")}>
        <Cover track={track} className="h-12 w-12" rounded="rounded-xl" iconSize={12} />
        <span className={cn("absolute inset-0 grid place-items-center rounded-xl bg-black/35 text-white transition", isCurrent ? "opacity-100" : "opacity-0 hover:opacity-100")}>
          <Play size={16} className="fill-current" />
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <Link to={to(`/tracks/${track.slug || track.id}`)} className="line-clamp-1 text-sm font-bold text-ink hover:text-brand">{track.title}</Link>
        <div className="line-clamp-1 text-[11px] text-muted">{(track.performers || []).map((p) => (locale === "ar" ? p.name_ar : p.name_en || p.name_ar)).join("، ")}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="rounded-full bg-surface2 px-2 py-0.5 text-muted ltr">{formatDuration(track.duration_sec, locale)}</span>
          {hasTiming ? (
            <span className="rounded-full bg-brand/12 px-2 py-0.5 font-semibold text-brand">{l("من الآية", "From ayah")} <span className="ltr">{formatDuration(Math.floor((startMs || 0) / 1000), locale)}</span></span>
          ) : (
            <span className="rounded-full bg-warn/10 px-2 py-0.5 text-warn">{l("بدون توقيت معتمد لهذه الآية", "No approved timing for this ayah")}</span>
          )}
        </div>
      </div>
      <button type="button" onClick={play} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gold text-[#1b1407] shadow-soft transition hover:scale-105" title={label} aria-label={label}>
        <Play size={15} className="fill-current" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Surah picker
// ---------------------------------------------------------------------------
function SurahPicker({ open, onClose, surahs, currentPage, onPick }: { open: boolean; onClose: () => void; surahs: any[]; currentPage: number; onPick: (s: any) => void }) {
  const { t, l, locale } = useI18n();
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return surahs;
    return surahs.filter((s) => s.name_ar.includes(needle) || String(s.number) === needle || (s.name_en || "").toLowerCase().includes(needle) || (s.name_en_translation || "").toLowerCase().includes(needle));
  }, [q, surahs]);
  return (
    <Modal open={open} onClose={onClose} title={l("اختر سورة", "Choose a surah")} size="lg">
      <div className="relative mb-4">
        <Search size={16} className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} className="input ps-10" placeholder={l("ابحث باسم السورة أو رقمها…", "Search by surah name or number…")} />
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {filtered.map((s) => (
          <button key={s.number} type="button" onClick={() => onPick(s)} className={cn("flex items-center gap-3 rounded-2xl border px-3 py-2.5 text-start transition hover:border-gold/60 hover:bg-surface2", currentPage === s.page_start ? "border-gold/60 bg-gold/10" : "border-line/70")}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/12 font-display text-sm font-bold text-brand">{num(s.number, locale)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-display text-base font-bold">{locale === "ar" ? s.name_ar : s.name_en || s.name_ar}</span>
              <span className="block truncate text-[11px] text-muted">{locale === "ar" ? s.name_en : s.name_ar} • {countPhrase(s.ayah_count, locale, "ayah")} • {l("صفحة", "page")} {num(s.page_start, locale)}</span>
            </span>
          </button>
        ))}
        {!filtered.length && <p className="col-span-full rounded-2xl bg-surface2 p-4 text-center text-sm text-muted">{t("no_results")}</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Mushaf page
// ---------------------------------------------------------------------------
export default function MushafPage() {
  const { t, l, locale, to } = useI18n();
  const [sp, setSp] = useSearchParams();
  const pageParam = Math.min(604, Math.max(1, parseInt(sp.get("page") || "1", 10) || 1));
  const edition = sp.get("riwaya") || HAFS;

  const [config, setConfig] = useState<any | null>(null);
  const [surahs, setSurahs] = useState<any[]>([]);
  const [isDesktop, setIsDesktop] = useState<boolean>(() => (typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true));
  const [bundles, setBundles] = useState<Record<number, any>>({});
  const [loadingPages, setLoadingPages] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [jumpValue, setJumpValue] = useState(String(pageParam));
  const [selectedAyah, setSelectedAyah] = useState<{ surah: number; ayah: number; text?: string } | null>(null);
  const [selectedSurah, setSelectedSurah] = useState<number | null>(null);
  const [ayahItems, setAyahItems] = useState<Track[] | null>(null);
  const [ayahLoading, setAyahLoading] = useState(false);
  const [ayahSearchedAll, setAyahSearchedAll] = useState(false);
  const [ayahError, setAyahError] = useState<string | null>(null);
  const [surahItems, setSurahItems] = useState<Track[] | null>(null);
  const [surahLoading, setSurahLoading] = useState(false);
  const [turnDir, setTurnDir] = useState<"next" | "prev" | "none">("none");
  const [editionOpen, setEditionOpen] = useState(false);

  const pointerRef = useRef<{ x: number; y: number; dragging: boolean; active: boolean }>({ x: 0, y: 0, dragging: false, active: false });
  const suppressClickRef = useRef(false);
  const player = usePlayer();

  const editions: any[] = config?.mushaf?.editions || [{ id: "hafs-kfqc", riwaya_id: "hafs", name_ar: "حفص عن عاصم", name_en: "Hafs 'an Asim" }];
  const editionMeta = editions.find((e) => e.id === edition) || editions[0];
  const isHafs = (editionMeta?.riwaya_id || "hafs") === "hafs";

  const basePage = isDesktop && pageParam % 2 === 0 ? pageParam - 1 : pageParam;
  const pages = useMemo(() => (isDesktop ? (basePage + 1 <= 604 ? [basePage, basePage + 1] : [basePage]) : [pageParam]), [isDesktop, basePage, pageParam]);

  // Load config, surahs, desktop media query.
  useEffect(() => {
    get("/api/config").then(setConfig).catch(() => undefined);
    get("/api/surahs").then((d) => setSurahs(d.surahs || [])).catch(() => undefined);
    const mq = window.matchMedia("(min-width: 1024px)");
    const handler = () => setIsDesktop(mq.matches);
    mq.addEventListener?.("change", handler);
    return () => mq.removeEventListener?.("change", handler);
  }, []);

  useEffect(() => setJumpValue(String(pageParam)), [pageParam]);

  // Load vector pages.
  useEffect(() => {
    let alive = true;
    const ctrl = new AbortController();
    setLoadingPages(true);
    setPageError(null);
    Promise.all(pages.map(async (p) => [p, await loadPage(p, edition, ctrl.signal)] as const))
      .then((entries) => {
        if (!alive) return;
        setBundles((prev) => {
          const next = { ...prev };
          for (const [p, b] of entries) next[p] = b;
          return next;
        });
        // Default selected surah to the first surah on the active/first page.
        const firstData = entries[0]?.[1]?.data;
        setSelectedSurah((cur) => {
          if (cur && firstData?.surahs_on_page?.some((s: any) => s.number === cur)) return cur;
          return firstData?.surahs_on_page?.[0]?.number ?? null;
        });
      })
      .catch((e: any) => {
        if (!alive || e?.name === "AbortError") return;
        setPageError(l("تعذر تحميل صفحات المصحف من المصدر. تحقق من اتصالك ثم أعد المحاولة.", "Could not load the Mushaf pages from the source. Check your connection and try again."));
      })
      .finally(() => alive && setLoadingPages(false));
    return () => {
      alive = false;
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages.join(","), edition, reloadTick]);

  const bundleFor = (p: number) => (bundles[p] && bundles[p].data?.riwaya_edition === edition ? bundles[p] : null);

  const goPage = useCallback(
    (target: number, dir: "next" | "prev" | "none" = "none") => {
      const p = Math.min(604, Math.max(1, target));
      setTurnDir(dir);
      const next = new URLSearchParams(sp);
      next.set("page", String(p));
      next.set("riwaya", edition);
      setSp(next);
      setSelectedAyah(null);
      setAyahItems(null);
      setAyahSearchedAll(false);
      setAyahError(null);
    },
    [sp, edition, setSp]
  );
  const nextPage = useCallback(() => {
    if (isDesktop) {
      if (basePage + 2 <= 604) goPage(basePage + 2, "next");
    } else if (pageParam < 604) goPage(pageParam + 1, "next");
  }, [isDesktop, basePage, pageParam, goPage]);
  const prevPage = useCallback(() => {
    if (isDesktop) {
      if (basePage - 2 >= 1) goPage(basePage - 2, "prev");
      else if (basePage > 1) goPage(1, "prev");
    } else if (pageParam > 1) goPage(pageParam - 1, "prev");
  }, [isDesktop, basePage, pageParam, goPage]);

  // Keyboard arrows (RTL mushaf): ArrowLeft = next, ArrowRight = prev.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable)) return;
      if (pickerOpen || editionOpen) return;
      if (e.key === "ArrowLeft" || e.key === "PageDown") {
        e.preventDefault();
        nextPage();
      } else if (e.key === "ArrowRight" || e.key === "PageUp") {
        e.preventDefault();
        prevPage();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nextPage, prevPage, pickerOpen, editionOpen]);

  // Pointer swipe (RTL: drag right => next, drag left => prev).
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointerRef.current = { x: e.clientX, y: e.clientY, dragging: false, active: true };
    suppressClickRef.current = false;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const st = pointerRef.current;
    if (!st.active) return;
    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;
    if (Math.abs(dx) > 26 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      st.dragging = true;
      suppressClickRef.current = true;
    }
  };
  const finishPointer = (e: React.PointerEvent, cancelled = false) => {
    const st = pointerRef.current;
    if (!st.active) return;
    st.active = false;
    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;
    if (!cancelled && st.dragging && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
      if (dx > 0) nextPage();
      else prevPage();
    }
    if (st.dragging) window.setTimeout(() => (suppressClickRef.current = false), 80);
    else suppressClickRef.current = false;
  };

  const selKey = selectedAyah ? `${selectedAyah.surah}:${selectedAyah.ayah}` : "";
  // Fetch recitations for the selected ayah (riwaya-filtered first; if empty, allow exploring all riwayat).
  useEffect(() => {
    if (!selectedAyah) {
      setAyahItems(null);
      return;
    }
    let alive = true;
    setAyahLoading(true);
    setAyahError(null);
    setAyahSearchedAll(false);
    const cacheKey = `${selectedAyah.surah}:${selectedAyah.ayah}:${editionMeta?.riwaya_id || "hafs"}`;
    const run = async () => {
      try {
        let items: Track[];
        if (recCache.has(cacheKey)) items = recCache.get(cacheKey)!;
        else {
          const d = await get(`/api/mushaf/ayah/${selectedAyah.surah}/${selectedAyah.ayah}/recitations?riwaya=${encodeURIComponent(editionMeta?.riwaya_id || "hafs")}`);
          items = d.items || [];
          recCache.set(cacheKey, items);
        }
        if (alive) setAyahItems(items);
      } catch (e) {
        if (alive) setAyahError(errText(e, locale));
      } finally {
        if (alive) setAyahLoading(false);
      }
    };
    run();
    return () => {
      alive = false;
    };
  }, [selKey, editionMeta?.riwaya_id, locale]);

  const searchAllRiwayat = async () => {
    if (!selectedAyah) return;
    setAyahLoading(true);
    setAyahSearchedAll(true);
    try {
      const d = await get(`/api/mushaf/ayah/${selectedAyah.surah}/${selectedAyah.ayah}/recitations`);
      setAyahItems(d.items || []);
    } catch (e) {
      setAyahError(errText(e, locale));
    } finally {
      setAyahLoading(false);
    }
  };

  // Fetch recitations for the selected surah.
  useEffect(() => {
    if (!selectedSurah) {
      setSurahItems(null);
      return;
    }
    let alive = true;
    setSurahLoading(true);
    const cacheKey = `surah:${selectedSurah}:${editionMeta?.riwaya_id || "hafs"}`;
    const run = async () => {
      try {
        let items: Track[];
        if (recCache.has(cacheKey)) items = recCache.get(cacheKey)!;
        else {
          const d = await get(`/api/mushaf/surah/${selectedSurah}/recitations?riwaya=${encodeURIComponent(editionMeta?.riwaya_id || "hafs")}`);
          items = d.items || [];
          recCache.set(cacheKey, items);
        }
        if (alive) setSurahItems(items);
      } catch {
        if (alive) setSurahItems([]);
      } finally {
        if (alive) setSurahLoading(false);
      }
    };
    run();
    return () => {
      alive = false;
    };
  }, [selectedSurah, editionMeta?.riwaya_id]);

  // Gather current page info for side panel.
  const activeBundles = pages.map((p) => ({ page: p, bundle: bundleFor(p) }));
  const pageSurahs: any[] = useMemo(() => {
    const map = new Map<number, any>();
    for (const { bundle } of activeBundles) {
      for (const s of bundle?.data?.surahs_on_page || []) map.set(s.number, s);
    }
    return Array.from(map.values());
  }, [activeBundles.map((x) => x.page + ":" + !!x.bundle).join(",")]);
  const selectedSurahMeta = surahs.find((s) => s.number === selectedSurah) || pageSurahs.find((s) => s.number === selectedSurah);

  // Page jump
  const submitJump = (e?: React.FormEvent) => {
    e?.preventDefault();
    const n = parseInt(jumpValue, 10);
    if (!Number.isFinite(n) || n < 1 || n > 604) return;
    goPage(n, n > pageParam ? "next" : "prev");
  };

  // Selecting ayah: capture the standard Hafs text from page data (only when edition is Hafs).
  const onSelectAyah = (surah: number, ayah: number) => {
    if (suppressClickRef.current) return;
    let text: string | undefined;
    if (isHafs) {
      for (const { bundle } of activeBundles) {
        const a = (bundle?.data?.ayahs || []).find((x: any) => Number(x.surah) === surah && Number(x.ayah) === ayah);
        if (a) {
          text = a.text_uthmani;
          break;
        }
      }
    }
    setSelectedAyah((cur) => (cur && cur.surah === surah && cur.ayah === ayah ? null : { surah, ayah, text }));
    setSelectedSurah(surah);
  };

  const changeEdition = (id: string) => {
    const next = new URLSearchParams(sp);
    next.set("riwaya", id);
    next.set("page", String(pageParam));
    setSp(next);
    setBundles({});
    setSelectedAyah(null);
    setAyahItems(null);
    setAyahSearchedAll(false);
    setEditionOpen(false);
  };

  const noPrev = isDesktop ? basePage <= 1 : pageParam <= 1;
  const noNext = isDesktop ? basePage + 2 > 604 : pageParam >= 604;

  return (
    <div className="container-page py-6 sm:py-8">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="kicker"><BookOpen size={14} /> {l("المصحف التفاعلي", "Interactive Mushaf")}</div>
          <h1 className="mt-1 font-display text-3xl font-bold">{l("مصحف المدينة النبوية — ٦٠٤ صفحات", "Madinah Mushaf — 604 pages")}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-7 text-muted">{l("صفحات متجهية من المصحف مع مناطق الآيات القابلة للنقر. اختر الرواية، واقلب الصفحات بالأسهم أو السحب أو لوحة المفاتيح، ثم اضغط أي آية لسماع التلاوات التي تحتويها من توقيتها الدقيق.", "Vector Mushaf pages with clickable ayah regions. Pick a riwaya, turn pages with arrows, swipe or keyboard, then click any ayah to hear recitations containing it from the exact ayah timing.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <button type="button" onClick={() => setEditionOpen((v) => !v)} className="btn-secondary btn-sm h-10" aria-expanded={editionOpen}>
              <Layers size={15} /> {locale === "ar" ? editionMeta?.name_ar : editionMeta?.name_en || editionMeta?.name_ar} <ChevronDownMini />
            </button>
            <AnimatePresence>
              {editionOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setEditionOpen(false)} />
                  <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} className="panel absolute end-0 top-[calc(100%+8px)] z-50 w-60 p-1.5 shadow-lift">
                    <div className="px-2.5 py-1.5 text-[11px] font-bold text-muted">{l("الرواية / طبعة المصحف", "Riwaya / Mushaf edition")}</div>
                    {editions.map((ed) => (
                      <button key={ed.id} type="button" onClick={() => changeEdition(ed.id)} className={cn("flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-start text-sm transition hover:bg-surface2", ed.id === edition && "bg-brand/12 font-bold text-brand")}>
                        <span>{locale === "ar" ? ed.name_ar : ed.name_en || ed.name_ar}</span>
                        {ed.id === edition && <span>✓</span>}
                      </button>
                    ))}
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
          <Button variant="secondary" size="sm" className="h-10" onClick={() => setPickerOpen(true)} icon={<List size={15} />}>
            {l("اختر سورة", "Choose surah")}
          </Button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="panel mb-5 flex flex-wrap items-center justify-between gap-3 p-3 sm:px-4">
        <div className="flex items-center gap-2">
          <button type="button" onClick={prevPage} disabled={noPrev} className="btn-icon h-10 w-10" aria-label={l("الصفحة السابقة", "Previous page")} title={l("الصفحة السابقة", "Previous page")}>
            <ChevronRight size={20} />
          </button>
          <form onSubmit={submitJump} className="flex items-center gap-1.5">
            <span className="text-xs text-muted">{l("صفحة", "Page")}</span>
            <input value={jumpValue} onChange={(e) => setJumpValue(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" className="input h-10 w-20 rounded-xl px-2 py-1.5 text-center text-sm font-bold" aria-label={l("رقم الصفحة", "Page number")} maxLength={3} />
            <span className="text-xs text-muted">/ {num(604, locale)}</span>
            <button type="submit" className="btn-secondary btn-sm h-10 px-3">{l("انتقال", "Go")}</button>
          </form>
          <button type="button" onClick={nextPage} disabled={noNext} className="btn-icon h-10 w-10" aria-label={l("الصفحة التالية", "Next page")} title={l("الصفحة التالية", "Next page")}>
            <ChevronLeft size={20} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
          {loadingPages && <span className="inline-flex items-center gap-1.5"><Spinner size={13} /> {l("جارٍ التحميل", "Loading")}</span>}
          <span className="chip py-1">{l(isDesktop ? "عرض مزدوج — صفحتان" : "عرض الصفحة الواحدة", isDesktop ? "Spread view — two pages" : "Single-page view")}</span>
          <span className="hidden items-center gap-1.5 sm:inline-flex"><kbd className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-sans text-[10px]">←</kbd> {l("تالية", "next")} <kbd className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-sans text-[10px]">→</kbd> {l("سابقة", "previous")}</span>
          <Link to={`${to("/browse")}?riwaya=${encodeURIComponent(editionMeta?.riwaya_id || "hafs")}`} className="font-semibold text-brand hover:underline">{l("تلاوات هذه الرواية", "Recitations in this riwaya")}</Link>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Mushaf area */}
        <div>
          {pageError ? (
            <EmptyState
              icon={<BookOpen size={26} />}
              title={l("تعذر تحميل صفحات المصحف", "Could not load Mushaf pages")}
              description={pageError}
              action={<Button onClick={() => setReloadTick((x) => x + 1)} icon={<RefreshCw size={15} />}>{t("retry")}</Button>}
            />
          ) : (
            <div
              className="relative touch-pan-y select-none overflow-hidden rounded-[2rem] border border-gold/30 bg-gradient-to-br from-[#072224] via-[#0b3b37] to-[#061a1b] p-4 shadow-lift sm:p-7"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={(e) => finishPointer(e)}
              onPointerCancel={(e) => finishPointer(e, true)}
              onClickCapture={(e) => {
                if (suppressClickRef.current) {
                  e.stopPropagation();
                  e.preventDefault();
                  suppressClickRef.current = false;
                }
              }}
            >
              <div className="pattern-stars pointer-events-none absolute inset-0 opacity-30" />
              <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/30 to-transparent" />
              <div key={`${edition}-${pages.join("-")}`} className={cn("relative mx-auto flex w-full items-start justify-center gap-3 sm:gap-5", turnDir === "next" ? "mushaf-turning-next" : turnDir === "prev" ? "mushaf-turning-prev" : "")}>
                {activeBundles.map(({ page, bundle }, i) => (
                  <div key={page} className={cn("relative min-w-0", isDesktop ? "w-1/2" : "w-full", isDesktop && bundle && "drop-shadow-[0_24px_30px_rgba(0,0,0,0.45)]")}>
                    <MushafPageView bundle={bundle} page={page} edition={edition} selected={selectedAyah} onSelectAyah={onSelectAyah} active={pages.length === 1 || page === (isDesktop && pageParam % 2 === 0 ? pageParam : basePage)} surahNames={Object.fromEntries(surahs.map((s: any) => [Number(s.number), s.name_ar]))} />
                  </div>
                ))}
              </div>
              {pages.length === 2 && <div className="pointer-events-none absolute inset-y-8 start-1/2 hidden w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-gold/30 to-transparent lg:block" />}
              <div className="relative mt-4 flex items-center justify-between gap-3">
                <button type="button" onClick={prevPage} disabled={noPrev} className="inline-flex items-center gap-1.5 rounded-full border border-gold/30 bg-black/25 px-4 py-2 text-xs font-semibold text-goldsoft backdrop-blur transition hover:bg-black/40 disabled:opacity-30">
                  <ChevronRight size={16} /> {l("السابقة", "Previous")}
                </button>
                <span className="text-[11px] text-goldsoft/70">{l("اسحب يميناً للتالية ويساراً للسابقة", "Swipe right for next, left for previous")}</span>
                <button type="button" onClick={nextPage} disabled={noNext} className="inline-flex items-center gap-1.5 rounded-full border border-gold/30 bg-black/25 px-4 py-2 text-xs font-semibold text-goldsoft backdrop-blur transition hover:bg-black/40 disabled:opacity-30">
                  {l("التالية", "Next")} <ChevronLeft size={16} />
                </button>
              </div>
            </div>
          )}
          <p className="mt-3 text-center text-[11px] leading-5 text-muted">
            {l("المحتوى المتجهي ومناطق الآيات من مصدر quran.ws المجاني، ويُعقَّم قبل العرض. النص العثماني المعتمد لا يُعدَّل.", "Vector pages and ayah polygons are fetched from the free quran.ws source and sanitised before rendering. The standard Uthmani text is never modified.")}
            {!isHafs && <> {l("الطبعة المعروضة بهذه الرواية؛ نصوص الآيات المحفوظة في المكتبة برواية حفص.", "Shown edition belongs to this riwaya; stored ayah texts in the library are Hafs.")}</>}
          </p>
        </div>

        {/* Side panel */}
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-[84px] lg:max-h-[calc(100vh-100px)] lg:overflow-y-auto lg:pe-1">
          {/* Surahs on page */}
          <section className="panel p-4">
            <div className="mb-2.5 flex items-center gap-2 text-sm font-bold"><BookOpen size={16} className="text-gold" /> {l("سور الصفحة المعروضة", "Surahs on this page")}</div>
            <div className="flex flex-wrap gap-1.5">
              {pageSurahs.length ? (
                pageSurahs.map((s: any) => (
                  <button key={s.number} type="button" onClick={() => { setSelectedSurah(s.number); setSelectedAyah(null); }} className={cn("chip py-1.5 transition", selectedSurah === s.number && "chip-active")} aria-pressed={selectedSurah === s.number}>
                    {num(s.number, locale)}. {s.name_ar}
                  </button>
                ))
              ) : (
                <span className="text-xs text-muted">{loadingPages ? t("loading") : "—"}</span>
              )}
            </div>
          </section>

          {/* Selected ayah */}
          <section className="panel p-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold"><Sparkles size={16} className="text-gold" /> {l("الآية المحددة", "Selected ayah")}</div>
              {selectedAyah && (
                <button type="button" onClick={() => setSelectedAyah(null)} className="rounded-full p-1 text-muted hover:bg-surface2" aria-label={t("close")}>
                  <X size={15} />
                </button>
              )}
            </div>
            {!selectedAyah ? (
              <p className="rounded-2xl border border-dashed border-line bg-surface2/50 p-4 text-center text-xs leading-6 text-muted">
                {l("اضغط على أي آية في صفحة المصحف لتظليلها وعرض نصها (لرواية حفص) والتلاوات التي تحتويها مع تشغيلها من توقيت الآية بالضبط.", "Click any ayah on the Mushaf page to highlight it, read its text (for Hafs), and see recitations containing it — playable from the exact ayah time.")}
              </p>
            ) : (
              <>
                <div className="rounded-2xl border border-gold/30 bg-gold/[0.06] p-3.5">
                  <div className="text-xs font-bold text-gold">
                    {(() => {
                      const name = surahs.find((s) => s.number === selectedAyah.surah)?.name_ar || pageSurahs.find((s: any) => s.number === selectedAyah.surah)?.name_ar;
                      return name ? `${l("سورة", "Surah")} ${name} • ` : "";
                    })()}
                    {l("الآية", "Ayah")} {num(selectedAyah.ayah, locale)}
                  </div>
                  {selectedAyah.text ? (
                    <p className="mt-2 font-quran text-[24px] leading-[2.2] text-ink" dir="rtl">{selectedAyah.text}</p>
                  ) : (
                    <p className="mt-1 text-[11px] leading-5 text-muted">{l("نص الآية المعتمد في المكتبة برواية حفص عن عاصم.", "The ayah text stored in the library follows Hafs 'an Asim.")}</p>
                  )}
                </div>
                <div className="mt-3">
                  <div className="mb-2 text-xs font-bold text-muted">{l("تلاوات تحتوي هذه الآية", "Recitations containing this ayah")} {isHafs ? "" : `• ${editionMeta?.name_ar}`}</div>
                  {ayahLoading ? (
                    <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted"><Spinner size={16} /> {t("loading")}</div>
                  ) : ayahError ? (
                    <p className="rounded-xl bg-danger/10 p-3 text-xs text-danger">{ayahError}</p>
                  ) : ayahItems && ayahItems.length > 0 ? (
                    <div className="space-y-2">
                      {ayahItems.map((tr) => (
                        <RecitationRow key={tr.id} track={tr} startMs={tr.ayah_timing ? tr.ayah_timing.start_ms : null} queue={ayahItems} label={l("تشغيل من توقيت الآية", "Play from ayah time")} mode="ayah" />
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-surface2/70 p-3.5 text-center text-xs leading-6 text-muted">
                      {l("لا توجد تلاوات منشورة بهذه الرواية تحتوي هذه الآية بتوقيت معتمد بعد.", "No published recitations in this riwaya contain this ayah with approved timing yet.")}
                      {!ayahSearchedAll && (
                        <button type="button" onClick={searchAllRiwayat} className="btn-secondary btn-sm mt-2 w-full">{l("البحث في جميع الروايات", "Search all riwayat")}</button>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>

          {/* Surah recitations */}
          <section className="panel p-4">
            <div className="mb-2.5 flex items-center gap-2 text-sm font-bold">
              <Mic2 size={16} className="text-gold" /> {l("تلاوات السورة", "Recitations of the surah")}
              {selectedSurahMeta && <span className="rounded-full bg-brand/12 px-2 py-0.5 text-[11px] font-semibold text-brand">{selectedSurahMeta.name_ar}</span>}
            </div>
            {!selectedSurah ? (
              <p className="text-xs text-muted">{l("اختر سورة من الأعلى.", "Choose a surah above.")}</p>
            ) : surahLoading ? (
              <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted"><Spinner size={16} /> {t("loading")}</div>
            ) : surahItems && surahItems.length > 0 ? (
              <div className="space-y-2">
                {surahItems.map((tr) => (
                  <RecitationRow key={tr.id} track={tr} startMs={tr.surah_timing ? tr.surah_timing.start_ms : null} queue={surahItems} label={l("تشغيل من بداية السورة", "Play from start of surah")} mode="surah" />
                ))}
              </div>
            ) : (
              <p className="rounded-2xl bg-surface2/70 p-3.5 text-center text-xs leading-6 text-muted">
                {l("لا توجد تلاوات منشورة لهذه السورة بهذه الرواية.", "No published recitations for this surah in this riwaya.")}{" "}
                <Link to={to(`/browse?surah=${selectedSurah}`)} className="font-semibold text-brand hover:underline">{l("تصفّح جميع الروايات", "Browse all riwayat")}</Link>
              </p>
            )}
          </section>
        </aside>
      </div>

      {pickerOpen && <SurahPicker open={pickerOpen} onClose={() => setPickerOpen(false)} surahs={surahs} currentPage={pageParam} onPick={(s) => { setPickerOpen(false); goPage(s.page_start, s.page_start > pageParam ? "next" : "prev"); }} />}
    </div>
  );
}

function ChevronDownMini() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M2.5 4.5L6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
