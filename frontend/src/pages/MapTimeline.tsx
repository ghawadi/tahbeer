import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import L from "leaflet";
import "leaflet.markercluster";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Clock3, Filter, Grid2X2, Map as MapIcon, MapPin, Pause, Play, Search, ZoomIn, ZoomOut, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useToast } from "../context/AppContexts";
import { usePlayer } from "../context/PlayerContext";
import { errText, get, type Track } from "../lib/api";
import { countPhrase, formatDuration, formatDualDate, num } from "../lib/format";
import { ActiveChips, FiltersPanel, readBrowseState } from "../components/filters";
import { Cover, Drawer, EmptyState, Spinner, cn } from "../components/ui";

function useUrlFilters() {
  const [sp, setSp] = useSearchParams();
  const state = useMemo(() => readBrowseState(sp), [sp]);
  const update = (mutator: (p: URLSearchParams) => void, opts: { keepPage?: boolean; replace?: boolean } = {}) => {
    const next = new URLSearchParams(sp);
    mutator(next);
    if (!opts.keepPage) next.delete("page");
    next.delete("view");
    setSp(next, { replace: !!opts.replace });
  };
  const toggle = (param: string, value: string) => {
    update((p) => {
      const cur = (p.get(param) || "").split(",").map((s) => s.trim()).filter(Boolean);
      const idx = cur.indexOf(value);
      if (idx >= 0) cur.splice(idx, 1);
      else cur.push(value);
      if (cur.length) p.set(param, cur.join(","));
      else p.delete(param);
      if (param === "hadith_book") { p.delete("hadith_chapter"); p.delete("hadith_number"); }
      if (param === "hadith_chapter") p.delete("hadith_number");
    });
  };
  const setParam = (param: string, value: string) => update((p) => { if (value) p.set(param, value); else p.delete(param); });
  const clearAll = () => { setSp(new URLSearchParams()); };
  const queryFor = (extra?: Record<string, string>) => {
    const copy = new URLSearchParams(sp);
    copy.delete("page");
    copy.delete("view");
    for (const [k, v] of Object.entries(extra || {})) copy.set(k, v);
    return copy.toString();
  };
  return { sp, setSp, state, toggle, setParam, clearAll, queryFor };
}

function SearchBox({ value, onDebounced }: { value: string; onDebounced: (v: string) => void }) {
  const { t } = useI18n();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    const tm = window.setTimeout(() => {
      if (text.trim() !== value) onDebounced(text.trim());
    }, 400);
    return () => window.clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className="relative min-w-[220px] flex-1">
      <Search size={16} className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-gold" />
      <input value={text} onChange={(e) => setText(e.target.value)} className="input h-10 rounded-full ps-10 pe-9 text-sm" placeholder={t("search_placeholder")} aria-label={t("search")} />
      {text && (
        <button type="button" onClick={() => { setText(""); onDebounced(""); }} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-surface2" aria-label={t("clear_all")}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}

// ===========================================================================
// Map page
// ===========================================================================
export function MapPage() {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const { sp, setSp, state, toggle, setParam, clearAll, queryFor } = useUrlFilters();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const selectedPlaceId = state.multi.place?.length === 1 ? state.multi.place[0] : "";
  const selectedPlace = useMemo(() => {
    if (!selectedPlaceId) return null;
    const marker = (data?.markers || []).find((m: any) => m.place?.id === selectedPlaceId);
    const facet = (data?.facets?.places || []).find((p: any) => p.id === selectedPlaceId);
    return marker?.place || facet || null;
  }, [data, selectedPlaceId]);
  const selectedPlaceLabel = selectedPlace
    ? locale === "ar"
      ? selectedPlace.display_ar || selectedPlace.name_ar
      : selectedPlace.display_en || selectedPlace.name_ar
    : selectedPlaceId;
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const clusterRef = useRef<any>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const player = usePlayer();
  const actionsRef = useRef({ play: (tr: Track) => player.playTrack(tr, { queue: [tr] }), nav: (path: string) => nav(to(path)) });
  actionsRef.current = { play: (tr) => player.playTrack(tr, { queue: [tr] }), nav: (path) => nav(to(path)) };

  const fetchData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams(sp);
        qs.delete("view");
        qs.delete("page");
        const d = await get(`/api/map?${qs.toString()}`, signal);
        setData(d);
        setError(null);
      } catch (e: any) {
        if (e?.name === "AbortError") return;
        if (e?.status === 401 && state.min_rating) {
          const next = new URLSearchParams(sp);
          next.delete("min_rating");
          setSp(next, { replace: true });
          return;
        }
        setError(errText(e, locale));
      } finally {
        setLoading(false);
      }
    },
    [sp, state.min_rating, setSp, locale]
  );
  useEffect(() => {
    const ctrl = new AbortController();
    fetchData(ctrl.signal);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp.toString()]);

  // Init Leaflet once.
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, { center: [24.0, 44.0], zoom: 4, zoomControl: true, attributionControl: true, minZoom: 2, worldCopyJump: true });
    mapRef.current = map;
    tileRef.current = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
    }).addTo(map);
    clusterRef.current = (L as any).markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 52,
      spiderfyOnMaxZoom: true,
      iconCreateFunction: (cluster: any) => {
        const total = cluster
          .getAllChildMarkers()
          .reduce((sum: number, m: any) => sum + Number(m.options?.trackCount || 0), 0);
        const shown = total || cluster.getChildCount();
        const sizeCls = shown < 10 ? "marker-cluster-small" : shown < 100 ? "marker-cluster-medium" : "marker-cluster-large";
        return L.divIcon({
          html: `<div><span>${num(shown, localeRef.current)}</span></div>`,
          className: `marker-cluster ${sizeCls}`,
          iconSize: new L.Point(40, 40),
        });
      },
    });
    map.addLayer(clusterRef.current);
    return () => {
      map.remove();
      mapRef.current = null;
      clusterRef.current = null;
    };
  }, []);

  // Sync markers whenever data changes.
  useEffect(() => {
    const map = mapRef.current;
    const cluster = clusterRef.current;
    if (!map || !cluster) return;
    cluster.clearLayers();
    const markers = data?.markers || [];
    const markerByPlace: Record<string, L.Marker> = {};
    for (const m of markers) {
      const pl = m.place;
      if (typeof pl.latitude !== "number" || typeof pl.longitude !== "number") continue;
      const isSelected = pl.id === selectedPlaceId;
      const icon = L.divIcon({ className: "", html: `<div class="tb-marker${isSelected ? " tb-marker-selected" : ""}"><span>${num(m.count, locale)}</span></div>`, iconSize: [38, 38], iconAnchor: [19, 36], popupAnchor: [0, -34] });
      const marker = L.marker([pl.latitude, pl.longitude], { icon, title: locale === "ar" ? pl.display_ar : pl.display_en, alt: pl.name_ar });
      (marker.options as any).trackCount = Number(m.count || 0);
      const popup = document.createElement("div");
      popup.className = "space-y-2 text-start";
      const head = document.createElement("div");
      const title = document.createElement("div");
      title.className = "font-display text-base font-bold";
      title.textContent = locale === "ar" ? pl.name_ar : pl.name_ar;
      const sub = document.createElement("div");
      sub.className = "text-xs opacity-70";
      sub.textContent = `${locale === "ar" ? pl.display_ar : pl.display_en} • ${countPhrase(m.count, locale, "recording")} • ${l("الدقة", "Precision")}: ${pl.precision}`;
      head.appendChild(title);
      head.appendChild(sub);
      popup.appendChild(head);
      const list = document.createElement("div");
      list.className = "space-y-1.5";
      for (const tr of m.preview || []) {
        const row = document.createElement("div");
        row.className = "flex items-center gap-2 rounded-xl border border-black/10 p-1.5";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#a37220] text-white";
        btn.textContent = "▶";
        btn.title = l("تشغيل", "Play");
        btn.addEventListener("click", () => { actionsRef.current.play(tr as Track); map.closePopup(); });
        const info = document.createElement("div");
        info.className = "min-w-0 flex-1";
        const tt = document.createElement("div");
        tt.className = "truncate text-xs font-bold";
        tt.textContent = tr.title;
        const sm = document.createElement("div");
        sm.className = "truncate text-[10px] opacity-70";
        sm.textContent = `${(tr.performers || []).map((p: any) => (locale === "ar" ? p.name_ar : p.name_en || p.name_ar)).join("، ")} • ${formatDuration(tr.duration_sec, locale)}`;
        info.appendChild(tt);
        info.appendChild(sm);
        const details = document.createElement("button");
        details.type = "button";
        details.className = "shrink-0 rounded-full border border-black/15 px-2 py-1 text-[10px] font-bold";
        details.textContent = l("التفاصيل", "Details");
        details.addEventListener("click", () => { map.closePopup(); actionsRef.current.nav(`/tracks/${tr.slug || tr.id}`); });
        row.appendChild(btn);
        row.appendChild(info);
        row.appendChild(details);
        list.appendChild(row);
      }
      popup.appendChild(list);
      const all = document.createElement("button");
      all.type = "button";
      all.className = "w-full rounded-full bg-[#0c5c53] px-3 py-1.5 text-xs font-bold text-white";
      all.textContent = l("عرض كل التسجيلات في هذا المكان", "Show all recordings at this place");
      all.addEventListener("click", () => { map.closePopup(); actionsRef.current.nav(`/browse?place=${pl.id}`); });
      popup.appendChild(all);
      marker.bindPopup(popup, { maxWidth: 330, minWidth: 250, className: "tb-map-popup" });
      markerByPlace[pl.id] = marker;
      cluster.addLayer(marker);
    }
    const focusMarker = selectedPlaceId ? markerByPlace[selectedPlaceId] : null;
    let focusTimer: number | undefined;
    if (focusMarker) {
      map.setView(focusMarker.getLatLng(), Math.max(map.getZoom(), 9), { animate: false });
      focusTimer = window.setTimeout(() => {
        const parent = (focusMarker as any).__parent;
        if (parent && typeof (cluster as any).zoomToShowLayer === "function") {
          (cluster as any).zoomToShowLayer(focusMarker, () => focusMarker.openPopup());
        } else {
          focusMarker.openPopup();
        }
      }, 180);
    } else if (markers.length) {
      try {
        const bounds = cluster.getBounds();
        if (bounds.isValid()) map.fitBounds(bounds.pad(0.22), { maxZoom: 9, animate: true });
      } catch {
        /* ignore */
      }
    }
    return () => {
      if (focusTimer) window.clearTimeout(focusTimer);
    };
  }, [data, locale, l, selectedPlaceId]);

  const activeFilterCount = Object.values(state.multi).reduce((n, arr) => n + arr.length, 0) + (state.q ? 1 : 0) + (state.min_rating ? 1 : 0) + (state.year_from ? 1 : 0) + (state.year_to ? 1 : 0) + (state.hadith_book ? 1 : 0) + (state.hadith_chapter ? 1 : 0) + (state.hadith_number ? 1 : 0);
  return (
    <div className="container-page py-7">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="kicker"><MapPin size={14} /> {l("خريطة أماكن التسجيل", "Recording places map")}</div>
          <h1 className="mt-1 font-display text-3xl font-bold">{l("من أين يأتي الصوت؟", "Where does the sound come from?")}</h1>
          <p className="mt-1 max-w-2xl text-sm leading-7 text-muted">{l("تصفّح أماكن التسجيل على الخريطة بنفس عوامل تصفية المكتبة. اضغط أي علامة لمعاينة التسجيلات وتشغيلها.", "Browse recording places with the same library filters. Click any marker to preview and play recordings.")}</p>
        </div>
        <div className="flex items-center rounded-full border border-line bg-surface p-1">
          <Link to={`${to("/browse")}${queryFor() ? `?${queryFor()}` : ""}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink"><Grid2X2 size={14} /> {l("بطاقات", "Cards")}</Link>
          <Link to={`${to("/timeline")}${queryFor() ? `?${queryFor()}` : ""}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink"><Clock3 size={14} /> {t("timeline")}</Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-white dark:text-[#041817]"><MapIcon size={14} /> {t("map")}</span>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <SearchBox value={state.q} onDebounced={(v) => setParam("q", v)} />
        <button type="button" onClick={() => setFiltersOpen(true)} className="btn-secondary btn-sm h-10 lg:hidden"><Filter size={15} /> {t("filters")}{activeFilterCount > 0 ? ` (${num(activeFilterCount, locale)})` : ""}</button>
        <span className="text-xs text-muted">{loading ? <Spinner size={14} /> : data ? l(`${countPhrase(data.total_tracks, "ar", "recording")} في ${countPhrase(data.markers.length, "ar", "place")}`, `${countPhrase(data.total_tracks, "en", "recording")} across ${countPhrase(data.markers.length, "en", "place")}`) : ""}</span>
      </div>

      {selectedPlaceId && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gold/30 bg-gold/[0.07] px-4 py-2.5 text-xs">
          <span className="inline-flex items-center gap-2 font-semibold text-ink/85">
            <MapPin size={14} className="text-gold" />
            {l("المكان المحدد", "Selected place")}: {selectedPlaceLabel}
          </span>
          <button type="button" onClick={() => setParam("place", "")} className="rounded-full border border-line bg-surface px-3 py-1 font-semibold text-brand transition hover:border-gold/50 hover:text-gold">
            {l("إظهار جميع الأماكن", "Show all places")}
          </button>
        </div>
      )}

      <div className="flex items-start gap-6">
        <aside className="sticky top-[84px] hidden max-h-[calc(100vh-104px)] w-[292px] shrink-0 overflow-y-auto panel p-4 lg:block">
          <FiltersPanel facets={data?.facets} state={state} onToggle={toggle} onSet={setParam} onClear={clearAll} onLogin={() => nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`)} />
        </aside>
        <div className="min-w-0 flex-1">
          <ActiveChips facets={data?.facets} state={state} onToggle={toggle} onSet={setParam} onClear={clearAll} onRemoveQuery={() => setParam("q", "")} />
          {error && !data ? (
            <EmptyState title={t("error_generic")} description={error} action={<button className="btn-secondary btn-sm" onClick={() => fetchData()}>{t("retry")}</button>} />
          ) : (
            <div className="relative overflow-hidden rounded-[2rem] border border-line bg-surface shadow-soft">
              <div ref={mapElRef} dir="ltr" className="h-[62vh] min-h-[430px] w-full" aria-label={l("خريطة أماكن التسجيل", "Recording places map")} />
              {loading && (
                <div className="pointer-events-none absolute inset-0 z-[500] grid place-items-center bg-surface/40 backdrop-blur-[1px]">
                  <span className="flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-xs font-semibold shadow-lift"><Spinner size={15} /> {t("loading")}</span>
                </div>
              )}
              {!loading && data && data.markers.length === 0 && (
                <div className="pointer-events-none absolute inset-0 z-[500] grid place-items-center bg-surface/60 p-4 backdrop-blur-[2px]">
                  <div className="pointer-events-auto max-w-md panel p-5 text-center">
                    <MapPin size={26} className="mx-auto text-gold" />
                    <h3 className="mt-2 font-display text-lg font-bold">{l("لا توجد أماكن مطابقة", "No matching places")}</h3>
                    <p className="mt-1 text-xs leading-6 text-muted">{l("لا توجد تسجيلات منشورة بإحداثيات ضمن عوامل التصفية الحالية.", "No published recordings with coordinates match the current filters.")}</p>
                    <button type="button" onClick={clearAll} className="btn-secondary btn-sm mt-3">{t("clear_all")}</button>
                  </div>
                </div>
              )}
            </div>
          )}
          {data?.markers?.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {data.markers.slice(0, 10).map((m: any) => (
                <button key={m.place.id} type="button" onClick={() => setParam("place", m.place.id)} className={cn("chip py-1.5 text-start transition hover:border-gold/60 hover:text-gold", selectedPlaceId === m.place.id && "chip-active")} title={l("تصفية حسب هذا المكان", "Filter by this place")}>
                  <MapPin size={12} className="text-gold" />
                  {locale === "ar" ? m.place.name_ar : m.place.name_ar}
                  <span className="rounded-full bg-surface2 px-1.5 text-[10px] text-muted">{num(m.count, locale)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <Drawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title={t("filters")}>
        <FiltersPanel facets={data?.facets} state={state} onToggle={toggle} onSet={setParam} onClear={clearAll} onLogin={() => { setFiltersOpen(false); nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`); }} />
      </Drawer>
    </div>
  );
}

// ===========================================================================
// Timeline page
// ===========================================================================
function TimelineItem({ tr, index }: { tr: Track; index: number }) {
  const { locale, l, to } = useI18n();
  const { current, isPlaying, togglePlay, playTrack } = usePlayer();
  const isCurrent = current?.id === tr.id;
  const date = formatDualDate(tr.recording, locale);
  const prec = tr.recording?.precision || "year";
  return (
    <motion.div initial={{ opacity: 0, x: 12 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true, margin: "-30px" }} transition={{ duration: 0.3, delay: Math.min(index * 0.025, 0.2) }} className={cn("group flex items-center gap-3 rounded-2xl border p-2.5 transition hover:bg-surface2/70", isCurrent ? "border-gold/60 bg-gold/5" : "border-line/70 bg-surface")}>
      <button
        type="button"
        className="relative shrink-0"
        onClick={() => (isCurrent ? togglePlay() : playTrack(tr, { queue: [tr] }))}
        aria-label={isCurrent && isPlaying ? l("إيقاف مؤقت", "Pause") : l("تشغيل", "Play")}
      >
        <Cover track={tr} className="h-16 w-16" rounded="rounded-xl" iconSize={14} />
        <span className={cn("absolute inset-0 grid place-items-center rounded-xl bg-black/35 text-white transition", isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
          {isCurrent && isPlaying ? <Pause size={19} className="fill-current" /> : <Play size={19} className="fill-current" />}
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <Link to={to(`/tracks/${tr.slug || tr.id}`)} className="line-clamp-1 font-semibold text-ink transition hover:text-brand">{tr.title}</Link>
        <div className="mt-0.5 line-clamp-1 text-xs text-muted">
          {(tr.performers || []).map((p) => (locale === "ar" ? p.name_ar : p.name_en || p.name_ar)).join("، ") || l("مؤدٍ غير معروف", "Unknown performer")}
          {tr.genre ? ` • ${locale === "ar" ? tr.genre.name_ar : tr.genre.name_en || tr.genre.name_ar}` : ""}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="rounded-full bg-gold/10 px-2 py-0.5 font-semibold text-gold">{prec === "day" ? date.long : prec === "month" ? date.long : date.long}</span>
          <span className="text-muted ltr">{formatDuration(tr.duration_sec, locale)}</span>
          {tr.place && <span className="hidden items-center gap-0.5 text-muted sm:inline-flex"><MapPin size={10} /> {locale === "ar" ? tr.place.city_ar : tr.place.city_en}</span>}
        </div>
      </div>
      <Link to={to(`/tracks/${tr.slug || tr.id}`)} className="btn-secondary btn-sm hidden shrink-0 sm:inline-flex">{l("التفاصيل", "Details")}</Link>
    </motion.div>
  );
}

export function TimelinePage() {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const nav = useNavigate();
  const location = useLocation();
  const { sp, setSp, state, toggle, setParam, clearAll, queryFor } = useUrlFilters();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [zoom, setZoom] = useState(1);

  const fetchData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams(sp);
        qs.delete("view");
        qs.delete("page");
        const d = await get(`/api/timeline?${qs.toString()}`, signal);
        setData(d);
        setError(null);
      } catch (e: any) {
        if (e?.name === "AbortError") return;
        if (e?.status === 401 && state.min_rating) {
          const next = new URLSearchParams(sp);
          next.delete("min_rating");
          setSp(next, { replace: true });
          return;
        }
        setError(errText(e, locale));
      } finally {
        setLoading(false);
      }
    },
    [sp, state.min_rating, setSp, locale]
  );
  useEffect(() => {
    const ctrl = new AbortController();
    fetchData(ctrl.signal);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp.toString()]);

  const items: Track[] = data?.items || [];
  // Build deterministic groups according to zoom level.
  const groups = useMemo(() => {
    const years = new Map<string, any>();
    for (const tr of items) {
      const y = tr.recording?.year;
      if (!y) continue;
      const prec = tr.recording?.precision || "year";
      const yKey = String(y);
      if (!years.has(yKey)) years.set(yKey, { year: y, yearItems: [] as Track[], months: new Map<string, any>() });
      const yg = years.get(yKey);
      if (prec === "year") {
        yg.yearItems.push(tr);
        continue;
      }
      const mo = tr.recording?.month;
      if (!mo) {
        yg.yearItems.push(tr);
        continue;
      }
      const mKey = `${y}-${String(mo).padStart(2, "0")}`;
      if (!yg.months.has(mKey)) yg.months.set(mKey, { month: mo, monthItems: [] as Track[], days: new Map<string, Track[]>() });
      const mg = yg.months.get(mKey);
      if (prec === "month" || !tr.recording?.day) {
        mg.monthItems.push(tr);
      } else {
        const dKey = String(tr.recording.day);
        if (!mg.days.has(dKey)) mg.days.set(dKey, []);
        mg.days.get(dKey)!.push(tr);
      }
    }
    const monthName = (y: number, m: number) => {
      try {
        return new Intl.DateTimeFormat(locale === "ar" ? "ar-SA-u-ca-gregory-nu-latn" : "en-GB", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 15)));
      } catch {
        return String(m);
      }
    };
    return Array.from(years.values())
      .sort((a, b) => b.year - a.year)
      .map((yg) => ({
        ...yg,
        months: Array.from(yg.months.entries())
          .sort((a, b) => b[0].localeCompare(a[0]))
          .map(([key, mg]) => ({
            ...mg,
            monthLabel: monthName(yg.year, mg.month),
            days: Array.from(mg.days.entries())
              .sort((a, b) => Number(b[0]) - Number(a[0]))
              .map(([day, arr]) => ({ day: Number(day), items: arr })),
          })),
      }));
  }, [items, locale]);

  const activeFilterCount = Object.values(state.multi).reduce((n, arr) => n + arr.length, 0) + (state.q ? 1 : 0) + (state.min_rating ? 1 : 0) + (state.year_from ? 1 : 0) + (state.year_to ? 1 : 0) + (state.hadith_book ? 1 : 0) + (state.hadith_chapter ? 1 : 0) + (state.hadith_number ? 1 : 0);
  let runningIndex = 0;
  const renderTrack = (tr: Track) => <TimelineItem key={tr.id} tr={tr} index={runningIndex++} />;

  return (
    <div className="container-page py-7">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="kicker"><Clock3 size={14} /> {l("الأرشيف الزمني", "Chronological archive")}</div>
          <h1 className="mt-1 font-display text-3xl font-bold">{l("عبر السنين", "Across the years")}</h1>
          <p className="mt-1 max-w-2xl text-sm leading-7 text-muted">{l("التسجيلات المؤرخة فقط، مجمّعة حسب السنة والشهر واليوم. استخدم مستوى التفصيل للتكبير والتصغير، وعوامل التصفية للتنقيب في الأرشيف.", "Only dated recordings appear, grouped by year, month and day. Use the detail level to zoom in and out, and filters to explore the archive.")}</p>
        </div>
        <div className="flex items-center rounded-full border border-line bg-surface p-1">
          <Link to={`${to("/browse")}${queryFor() ? `?${queryFor()}` : ""}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink"><Grid2X2 size={14} /> {l("بطاقات", "Cards")}</Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-white dark:text-[#041817]"><Clock3 size={14} /> {t("timeline")}</span>
          <Link to={`${to("/map")}${queryFor() ? `?${queryFor()}` : ""}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink"><MapIcon size={14} /> {t("map")}</Link>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <SearchBox value={state.q} onDebounced={(v) => setParam("q", v)} />
        <button type="button" onClick={() => setFiltersOpen(true)} className="btn-secondary btn-sm h-10 lg:hidden"><Filter size={15} /> {t("filters")}{activeFilterCount > 0 ? ` (${num(activeFilterCount, locale)})` : ""}</button>
        <div className="flex items-center gap-1 rounded-full border border-line bg-surface p-1">
          <button type="button" onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom <= 0} className="btn-icon h-8 w-8 border-transparent bg-transparent" title={l("تصغير التفصيل", "Zoom out")} aria-label={l("تصغير التفصيل", "Zoom out")}><ZoomOut size={15} /></button>
          <span className="px-2 text-[11px] font-semibold text-muted">{zoom === 0 ? l("سنوات", "Years") : zoom === 1 ? l("سنوات وأشهر", "Years & months") : l("سنوات وأشهر وأيام", "Years, months & days")}</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(2, z + 1))} disabled={zoom >= 2} className="btn-icon h-8 w-8 border-transparent bg-transparent" title={l("تكبير التفصيل", "Zoom in")} aria-label={l("تكبير التفصيل", "Zoom in")}><ZoomIn size={15} /></button>
        </div>
        <span className="text-xs text-muted">{loading ? <Spinner size={14} /> : data ? l(`عرض ${num(data.returned, locale)} من أصل ${countPhrase(data.total, "ar", "recording")}`, `Showing ${data.returned} of ${countPhrase(data.total, "en", "recording")}`) : ""}</span>
      </div>

      <div className="flex items-start gap-6">
        <aside className="sticky top-[84px] hidden max-h-[calc(100vh-104px)] w-[292px] shrink-0 overflow-y-auto panel p-4 lg:block">
          <FiltersPanel facets={data?.facets} state={state} onToggle={toggle} onSet={setParam} onClear={clearAll} onLogin={() => nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`)} />
        </aside>
        <div className="min-w-0 flex-1">
          <ActiveChips facets={data?.facets} state={state} onToggle={toggle} onSet={setParam} onClear={clearAll} onRemoveQuery={() => setParam("q", "")} />
          {data?.truncated && <p className="mb-4 rounded-2xl border border-warn/30 bg-warn/10 px-4 py-2.5 text-xs text-warn">{l("يُعرض أول 2000 تسجيل مؤرخ. ضيّق البحث أو التصفية لرؤية نتائج أقدم.", "Showing the first 2,000 dated recordings. Narrow your search or filters to see older results.")}</p>}
          {error && !data ? (
            <EmptyState title={t("error_generic")} description={error} action={<button className="btn-secondary btn-sm" onClick={() => fetchData()}>{t("retry")}</button>} />
          ) : loading && !data ? (
            <div className="space-y-3">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-24" />)}</div>
          ) : !items.length ? (
            <EmptyState icon={<Clock3 size={26} />} title={l("لا توجد تسجيلات مؤرخة مطابقة", "No dated recordings match")} description={l("التسجيلات غير المؤرخة لا تظهر في الخط الزمني. جرّب توسيع البحث أو إزالة بعض عوامل التصفية.", "Undated recordings do not appear in the timeline. Try broadening your search or clearing some filters.")} action={<button type="button" className="btn-secondary btn-sm" onClick={clearAll}>{t("clear_all")}</button>} />
          ) : (
            <div className="relative space-y-8">
              <div className="pointer-events-none absolute bottom-0 top-0 start-[19px] hidden w-px bg-gradient-to-b from-gold/60 via-line to-transparent sm:block" />
              {groups.map((yg) => (
                <section key={yg.year} className="relative sm:ps-12">
                  <div className="absolute start-0 top-1 hidden h-10 w-10 place-items-center rounded-2xl border border-gold/50 bg-surface font-display text-xs font-bold text-gold shadow-soft sm:grid">{num(yg.year, locale)}</div>
                  <div className="mb-3 flex items-baseline gap-2">
                    <h2 className="font-display text-2xl font-bold">{num(yg.year, locale)} <span className="text-base font-medium text-muted">{l("م", "CE")}</span></h2>
                    <span className="text-xs text-muted">{countPhrase(countYear(yg), locale, "recording")}</span>
                  </div>
                  {yg.yearItems.length > 0 && <div className="mb-4 space-y-2">{yg.yearItems.map(renderTrack)}</div>}
                  {zoom >= 1 &&
                    yg.months.map((mg: any) => (
                      <div key={`${yg.year}-${mg.month}`} className="mb-4">
                        <div className="mb-2 flex items-center gap-2">
                          <span className="h-1.5 w-1.5 rounded-full bg-gold" />
                          <h3 className="font-display text-lg font-bold text-ink/90">{mg.monthLabel} <span className="text-sm font-medium text-muted">{num(yg.year, locale)}</span></h3>
                          <span className="text-[11px] text-muted">{num(countMonth(mg), locale)}</span>
                        </div>
                        {mg.monthItems.length > 0 && <div className="mb-2 space-y-2">{mg.monthItems.map(renderTrack)}</div>}
                        {zoom >= 2 &&
                          mg.days.map((dg: any) => (
                            <div key={`${yg.year}-${mg.month}-${dg.day}`} className="mb-3 border-s-2 border-dashed border-line ps-3 sm:ps-4">
                              <div className="mb-1.5 text-xs font-bold text-muted">{l("اليوم", "Day")} {num(dg.day, locale)} • {mg.monthLabel} {num(yg.year, locale)}</div>
                              <div className="space-y-2">{dg.items.map(renderTrack)}</div>
                            </div>
                          ))}
                        {zoom < 2 && mg.days.length > 0 && (
                          <button type="button" onClick={() => setZoom(2)} className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"><ZoomIn size={13} /> {l(`عرض ${countPhrase(countDays(mg), "ar", "recording")} حسب اليوم`, `Show ${countPhrase(countDays(mg), "en", "recording")} by day`)}</button>
                        )}
                      </div>
                    ))}
                  {zoom === 0 && yg.months.length > 0 && (
                    <button type="button" onClick={() => setZoom(1)} className="text-xs font-semibold text-brand hover:underline">{l(`تكبير لعرض الأشهر (${countPhrase(countMonths(yg), "ar", "recording")})`, `Zoom in for months (${countPhrase(countMonths(yg), "en", "recording")})`)}</button>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      <Drawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title={t("filters")}>
        <FiltersPanel facets={data?.facets} state={state} onToggle={toggle} onSet={setParam} onClear={clearAll} onLogin={() => { setFiltersOpen(false); nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`); }} />
      </Drawer>
    </div>
  );
}

function countMonth(mg: any): number {
  let n = mg.monthItems.length;
  for (const d of mg.days) n += d.items.length;
  return n;
}
function countDays(mg: any): number {
  let n = 0;
  for (const d of mg.days) n += d.items.length;
  return n;
}
function countMonths(yg: any): number {
  let n = yg.yearItems.length;
  for (const m of yg.months) n += countMonth(m);
  return n;
}
function countYear(yg: any): number {
  let n = yg.yearItems.length;
  for (const m of yg.months) n += countMonth(m);
  return n;
}
