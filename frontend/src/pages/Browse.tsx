import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDownAZ,
  ArrowUpAZ,
  CheckSquare,
  Compass,
  Edit3,
  Filter,
  Grid2X2,
  Heart,
  ListMusic,
  Map as MapIcon,
  Search,
  SlidersHorizontal,
  Star,
  Clock3,
  X,
  ShieldCheck,
  Send,
  Trash2,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useStaffAuth, useToast } from "../context/AppContexts";
import { del, errText, get, patch, post, qs, type Track } from "../lib/api";
import { num, countPhrase, arCount } from "../lib/format";
import { ActiveChips, FiltersPanel, readBrowseState } from "../components/filters";
import { TrackCard, Stars } from "../components/tracks";
import { Button, Drawer, EmptyState, Field, Modal, Pagination, Spinner, cn } from "../components/ui";

const SORTS: { value: string; ar: string; en: string }[] = [
  { value: "upload_date", ar: "تاريخ الإضافة", en: "Upload date" },
  { value: "title", ar: "العنوان", en: "Title" },
  { value: "recording_date", ar: "تاريخ التسجيل", en: "Recording date" },
  { value: "audio_type", ar: "التصنيف", en: "Type" },
  { value: "length", ar: "المدة", en: "Length" },
  { value: "performer", ar: "المؤدي", en: "Performer" },
  { value: "place", ar: "المكان", en: "Place" },
  { value: "private_rating", ar: "تقييمي الخاص", en: "My private rating" },
  { value: "play_count", ar: "عدد مرات التشغيل", en: "Play count" },
];

function BulkPlaylistModal({ open, onClose, selectedIds, onDone }: { open: boolean; onClose: () => void; selectedIds: string[]; onDone: () => void }) {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [playlists, setPlaylists] = useState<any[]>([]);
  const [pid, setPid] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    get("/api/playlists")
      .then((d) => {
        setPlaylists(d.items || []);
        if (d.items?.length) setPid(d.items[0].id);
      })
      .catch(() => undefined);
  }, [open]);
  const apply = async () => {
    if (!pid) return;
    setBusy(true);
    try {
      const d = await post("/api/library/bulk", { action: "playlist_add", track_ids: selectedIds, playlist_id: pid });
      toast(l(`تمت إضافة ${countPhrase(d.affected, "ar", "recording")} إلى قائمة التشغيل.`, `Added ${countPhrase(d.affected, "en", "recording")} to the playlist.`), "success");
      onDone();
      onClose();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={l("إضافة المحدد إلى قائمة تشغيل", "Add selected to playlist")} size="sm" footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button onClick={apply} loading={busy} disabled={!pid}>{t("apply")}</Button></>}>
      {!playlists.length ? (
        <p className="rounded-2xl bg-surface2 p-4 text-sm text-muted">{l("لا توجد قوائم تشغيل. أنشئ قائمة من صفحة المكتبة أولاً.", "No playlists yet. Create one from your library first.")}</p>
      ) : (
        <Field label={l("قائمة التشغيل", "Playlist")}>
          <select className="input" value={pid} onChange={(e) => setPid(e.target.value)}>
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({p.item_count})</option>
            ))}
          </select>
        </Field>
      )}
    </Modal>
  );
}

function BulkRateModal({ open, onClose, selectedIds, onDone }: { open: boolean; onClose: () => void; selectedIds: string[]; onDone: () => void }) {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [rating, setRating] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    if (!rating) return;
    setBusy(true);
    try {
      const d = await post("/api/library/bulk", { action: "rating", track_ids: selectedIds, rating });
      toast(l(`حُفظ تقييمك الخاص على ${countPhrase(d.affected, "ar", "recording")}.`, `Your private rating was saved for ${countPhrase(d.affected, "en", "recording")}.`), "success");
      onDone();
      onClose();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={l("تقييم المحدد (خاص)", "Rate selected (private)")} size="sm" footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button onClick={apply} loading={busy} disabled={!rating}>{t("apply")}</Button></>}>
      <div className="flex flex-col items-center gap-3 py-3">
        <Stars value={rating} onChange={setRating} size={34} />
        <p className="text-center text-xs leading-6 text-muted">{l("سيُحفظ التقييم لكل التسجيلات المحددة بشكل خاص، ولن يؤثر في نسخ التنزيل المخزنة إلا بإعادة توليدها.", "This private rating is saved for all selected recordings; cached download copies are invalidated and regenerated when needed.")}</p>
      </div>
    </Modal>
  );
}

function BulkEditModal({ open, onClose, selectedIds, onDone }: { open: boolean; onClose: () => void; selectedIds: string[]; onDone: (results?: any) => void }) {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [options, setOptions] = useState<any>(null);
  const [genre, setGenre] = useState("");
  const [place, setPlace] = useState("");
  const [recDate, setRecDate] = useState("");
  const [addTags, setAddTags] = useState("");
  const [removeTags, setRemoveTags] = useState("");
  const [addMaq, setAddMaq] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    get("/api/options").then(setOptions).catch(() => undefined);
    setGenre(""); setPlace(""); setRecDate(""); setAddTags(""); setRemoveTags(""); setAddMaq([]);
  }, [open]);
  const apply = async () => {
    const fields: any = {};
    if (genre) fields.genre_id = genre;
    if (place) fields.place_id = place === "__unknown__" ? null : place;
    if (recDate) fields.recording_date = recDate;
    if (addTags.trim()) fields.add_tags = addTags.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    if (removeTags.trim()) fields.remove_tags = removeTags.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    if (addMaq.length) fields.add_maqamat = addMaq;
    if (!Object.keys(fields).length) {
      toast(l("اختر حقلاً واحداً على الأقل للتعديل الجماعي.", "Choose at least one field to bulk edit."), "info");
      return;
    }
    setBusy(true);
    try {
      const d = await post("/api/staff/tracks/bulk", { action: "edit", ids: selectedIds, fields });
      const failed = (d.results || []).filter((r: any) => !r.ok);
      toast(l(`تم تحديث ${countPhrase(d.changed, "ar", "recording")}.${failed.length ? ` تعذر تعديل ${countPhrase(failed.length, "ar", "recording")}.` : ""}`, `Updated ${countPhrase(d.changed, "en", "recording")}.${failed.length ? ` ${failed.length} failed.` : ""}`), failed.length ? "info" : "success");
      onDone(d.results);
      onClose();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={l(`تعديل جماعي: ${countPhrase(selectedIds.length, "ar", "recording")}`, `Bulk edit: ${countPhrase(selectedIds.length, "en", "recording")}`)} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button onClick={apply} loading={busy}>{t("apply")}</Button></>}>
      <div className="space-y-4">
        <p className="rounded-2xl bg-surface2/70 p-3 text-xs leading-6 text-muted">{l("الحقول الفارغة لن تُغيَّر. أي تعديل يغيّر البيانات المضمّنة الموقّعة سيعيد توقيع الملف الرئيسي ويزيد إصداره بمقدار ١ لكل تسجيل.", "Empty fields are left unchanged. Any change to signed embedded metadata re-signs the master and increments each affected recording’s version by exactly 1.")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={l("نوع الصوت / التصنيف", "Audio type / genre")}>
            <select className="input" value={genre} onChange={(e) => setGenre(e.target.value)}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              {(options?.genres || []).map((g: any) => (
                <option key={g.id} value={g.id}>{locale === "ar" ? g.name_ar : g.name_en || g.name_ar}</option>
              ))}
            </select>
          </Field>
          <Field label={l("مكان التسجيل", "Recording place")}>
            <select className="input" value={place} onChange={(e) => setPlace(e.target.value)}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              <option value="__unknown__">{l("إلغاء المكان (غير معروف)", "Clear place (unknown)")}</option>
              {(options?.places || []).map((p: any) => (
                <option key={p.id} value={p.id}>{p.display_ar}</option>
              ))}
            </select>
          </Field>
          <Field label={l("تاريخ التسجيل (YYYY أو YYYY-MM أو YYYY-MM-DD)", "Recording date (YYYY, YYYY-MM or YYYY-MM-DD)")}>
            <input className="input" dir="ltr" placeholder="2024-03-15" value={recDate} onChange={(e) => setRecDate(e.target.value.trim())} />
          </Field>
          <Field label={l("إضافة وسوم (مفصولة بفاصلة)", "Add custom tags (comma-separated)")}>
            <input className="input" value={addTags} onChange={(e) => setAddTags(e.target.value)} placeholder={l("تراويح، رمضان", "taraweeh, ramadan")} />
          </Field>
          <Field label={l("إزالة وسوم (مفصولة بفاصلة)", "Remove custom tags (comma-separated)")}>
            <input className="input" value={removeTags} onChange={(e) => setRemoveTags(e.target.value)} />
          </Field>
          <Field label={l("إضافة مقامات", "Add maqamat")}>
            <div className="flex flex-wrap gap-1.5">
              {(options?.maqamat || []).map((m: any) => {
                const val = m.name_ar;
                const active = addMaq.includes(val);
                return (
                  <button key={val} type="button" onClick={() => setAddMaq((prev) => (active ? prev.filter((x) => x !== val) : [...prev, val]))} className={cn("chip py-1.5", active && "chip-active")}>
                    {val}
                  </button>
                );
              })}
            </div>
          </Field>
        </div>
      </div>
    </Modal>
  );
}

function BulkBar({ selectedIds, staff, onClear, onChanged }: { selectedIds: string[]; staff: boolean; onClear: () => void; onChanged: () => void }) {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const requireUser = (): boolean => {
    if (user) return true;
    toast(l("سجّل الدخول لاستخدام إجراءات المكتبة.", "Sign in to use library actions."), "info");
    nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
    return false;
  };
  const libraryBulk = async (action: string) => {
    if (!requireUser()) return;
    setBusy(action);
    try {
      const d = await post("/api/library/bulk", { action, track_ids: selectedIds });
      toast(l(`تم تحديث ${countPhrase(d.affected, "ar", "recording")}.`, `Updated ${countPhrase(d.affected, "en", "recording")}.`), "success");
      onChanged();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };
  const staffBulk = async (action: "publish" | "unpublish") => {
    setBusy(action);
    try {
      const d = await post("/api/staff/tracks/bulk", { action, ids: selectedIds });
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      toast(l(`${action === "publish" ? "نُشر" : "أُلغي نشر"} ${countPhrase(d.changed, "ar", "recording")}.${failed ? ` فشل ${num(failed, locale)}.` : ""}`, `${action === "publish" ? "Published" : "Unpublished"} ${countPhrase(d.changed, "en", "recording")}.${failed ? ` ${failed} failed.` : ""}`), failed ? "info" : "success");
      onChanged();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[70] flex justify-center px-3 sm:bottom-28">
        <div className="panel pointer-events-auto flex max-w-[96vw] flex-wrap items-center justify-center gap-2 px-3 py-2.5 shadow-lift">
          <span className="rounded-full bg-brand/15 px-3 py-1 text-xs font-bold text-brand">{l(`المحدد: ${num(selectedIds.length, locale)}`, `Selected: ${selectedIds.length}`)}</span>
          <Button size="sm" variant="secondary" onClick={() => libraryBulk("favorite")} loading={busy === "favorite"} icon={<Heart size={14} />}>{l("مفضلة", "Favorite")}</Button>
          <Button size="sm" variant="secondary" onClick={() => requireUser() && setPlaylistOpen(true)} icon={<ListMusic size={14} />}>{l("قائمة تشغيل", "Playlist")}</Button>
          <Button size="sm" variant="secondary" onClick={() => requireUser() && setRateOpen(true)} icon={<Star size={14} />}>{l("تقييم", "Rate")}</Button>
          {staff && (
            <>
              <Button size="sm" variant="secondary" onClick={() => staffBulk("publish")} loading={busy === "publish"} icon={<Send size={14} />}>{l("نشر", "Publish")}</Button>
              <Button size="sm" variant="secondary" onClick={() => staffBulk("unpublish")} loading={busy === "unpublish"} icon={<ShieldCheck size={14} />}>{l("إلغاء النشر", "Unpublish")}</Button>
              <Button size="sm" variant="secondary" onClick={() => setEditOpen(true)} icon={<Edit3 size={14} />}>{l("تعديل جماعي", "Bulk edit")}</Button>
            </>
          )}
          <button type="button" onClick={onClear} className="btn-icon h-8 w-8" aria-label={t("clear_all")} title={t("clear_all")}>
            <X size={15} />
          </button>
        </div>
      </div>
      {playlistOpen && <BulkPlaylistModal open onClose={() => setPlaylistOpen(false)} selectedIds={selectedIds} onDone={onChanged} />}
      {rateOpen && <BulkRateModal open onClose={() => setRateOpen(false)} selectedIds={selectedIds} onDone={onChanged} />}
      {editOpen && <BulkEditModal open onClose={() => setEditOpen(false)} selectedIds={selectedIds} onDone={onChanged} />}
    </>
  );
}

export default function BrowsePage() {
  const { t, l, locale, to, isRTL } = useI18n();
  const { user } = useAuth();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [sp, setSp] = useSearchParams();
  const state = useMemo(() => readBrowseState(sp), [sp]);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [qInput, setQInput] = useState(state.q);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const mountedRef = useRef(false);
  const skipSaveRef = useRef(false);
  const justRestoredRef = useRef(false);
  const qDebounceRef = useRef<number | null>(null);

  // Restore remembered filters once (browser-level), unless the URL is a deep link.
  useEffect(() => {
    mountedRef.current = true;
    try {
      const saved = localStorage.getItem("tb-browse-query");
      const hasParams = Array.from(sp.keys()).some((k) => !["page", "per_page", "sort", "order"].includes(k));
      if (!hasParams && saved && sp.toString() === "") {
        justRestoredRef.current = true;
        setSp(new URLSearchParams(saved), { replace: true });
      } else if (sp.toString() === "") {
        skipSaveRef.current = true;
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Remember filter state in the browser (excluding pagination).
  useEffect(() => {
    if (!mountedRef.current) return;
    if (skipSaveRef.current) {
      skipSaveRef.current = false;
      return;
    }
    if (justRestoredRef.current) {
      justRestoredRef.current = false;
    }
    try {
      const copy = new URLSearchParams(sp);
      copy.delete("page");
      copy.delete("per_page");
      if (copy.toString()) localStorage.setItem("tb-browse-query", copy.toString());
      else localStorage.removeItem("tb-browse-query");
    } catch {
      /* ignore */
    }
  }, [sp]);

  const fetchData = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const d = await get(`/api/tracks?${sp.toString()}`, signal);
        setData(d);
        setError(null);
      } catch (e: any) {
        if (e?.name === "AbortError") return;
        if (e?.status === 401 && state.min_rating) {
          const next = new URLSearchParams(sp);
          next.delete("min_rating");
          next.delete("page");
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
    setSelected(new Set());
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp.toString()]);

  // Sync local search field when URL changes externally; debounce typing into URL.
  useEffect(() => {
    setQInput(state.q);
  }, [state.q]);
  useEffect(() => {
    if (qInput === state.q) return;
    if (qDebounceRef.current) window.clearTimeout(qDebounceRef.current);
    qDebounceRef.current = window.setTimeout(() => {
      update((p) => {
        if (qInput.trim()) p.set("q", qInput.trim());
        else p.delete("q");
      }, { replace: true });
    }, 420);
    return () => {
      if (qDebounceRef.current) window.clearTimeout(qDebounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qInput]);

  const update = (mutator: (p: URLSearchParams) => void, opts: { keepPage?: boolean; replace?: boolean } = {}) => {
    const next = new URLSearchParams(sp);
    mutator(next);
    if (!opts.keepPage) next.delete("page");
    setSp(next, { replace: !!opts.replace });
  };
  const toggleFilter = (param: string, value: string) => {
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
  const setParam = (param: string, value: string) => {
    update((p) => {
      if (value) p.set(param, value);
      else p.delete(param);
    });
  };
  const clearAll = () => {
    try {
      localStorage.removeItem("tb-browse-query");
    } catch {
      /* ignore */
    }
    skipSaveRef.current = true;
    setQInput("");
    setSp(new URLSearchParams());
  };
  const setPage = (page: number) => update((p) => { if (page <= 1) p.delete("page"); else p.set("page", String(page)); }, { keepPage: true });
  const setSort = (sort: string) => update((p) => { p.set("sort", sort); p.delete("page"); });
  const toggleOrder = () => update((p) => { const cur = state.order || (["title", "performer", "place", "audio_type"].includes(state.sort) ? "asc" : "desc"); p.set("order", cur === "asc" ? "desc" : "asc"); p.delete("page"); });
  const effectiveOrder = state.order || (["title", "performer", "place", "audio_type"].includes(state.sort) ? "asc" : "desc");
  const currentQueryForView = () => {
    const copy = new URLSearchParams(sp);
    copy.delete("page");
    return copy.toString();
  };
  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else if (n.size < 100) n.add(id);
      else toast(l("الحد الأقصى ١٠٠ تسجيل للتحديد الجماعي.", "Bulk selection is limited to 100 recordings."), "info");
      return n;
    });
  };
  const selectedIds = useMemo(() => Array.from(selected), [selected]);
  const items: Track[] = data?.items || [];
  const staffMode = !!staff;
  const activeFilterCount = Object.values(state.multi).reduce((n, arr) => n + arr.length, 0) + (state.q ? 1 : 0) + (state.min_rating ? 1 : 0) + (state.year_from ? 1 : 0) + (state.year_to ? 1 : 0) + (state.hadith_book ? 1 : 0) + (state.hadith_chapter ? 1 : 0) + (state.hadith_number ? 1 : 0);

  return (
    <div className="container-page py-8">
      {/* Intro */}
      <div className="relative mb-7 overflow-hidden rounded-[2rem] border border-line/70 bg-surface/75 p-6 sm:p-8">
        <div className="pattern-stars pointer-events-none absolute inset-0 opacity-30" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <div className="kicker"><Compass size={14} /> {l("المكتبة الصوتية", "The vocal library")}</div>
            <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{l("ابحث واستكشف بعناية", "Search and explore with precision")}</h1>
            <p className="mt-3 text-sm leading-7 text-muted sm:text-[15px]">{l("بحث نصي كامل في العناوين والمؤدين والأماكن والتصنيفات والمقامات والسور والروايات والوسوم، مع تصفية بعدة عوامل مجتمعة.", "Full-text search across titles, performers, places, genres, maqamat, surahs, riwayat and tags, with multi-factor filtering.")}</p>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-line bg-bg/50 px-3 py-2 text-xs text-muted">
            <span className="h-2 w-2 animate-pulse rounded-full bg-gold" />
            {l("تتحدث خيارات التصفية والعدادات مع المكتبة المنشورة", "Facets and counts reflect the published catalog")}
          </div>
        </div>
        {/* Search */}
        <div className="relative mt-6">
          <Search size={19} className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2 text-gold", isRTL ? "right-4" : "left-4")} />
          <input
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (qDebounceRef.current) window.clearTimeout(qDebounceRef.current);
                update((p) => { if (qInput.trim()) p.set("q", qInput.trim()); else p.delete("q"); });
              }
            }}
            className="input h-14 rounded-2xl bg-surface ps-12 pe-12 text-base shadow-soft"
            placeholder={t("search_placeholder")}
            aria-label={t("search")}
          />
          {qInput && (
            <button type="button" onClick={() => { setQInput(""); if (qDebounceRef.current) window.clearTimeout(qDebounceRef.current); setParam("q", ""); }} className="absolute end-4 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted hover:bg-surface2 hover:text-ink" aria-label={t("clear_all")}>
              <X size={17} />
            </button>
          )}
        </div>
      </div>

      {/* Toolbar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setFiltersOpen(true)} className="btn-secondary btn-sm h-10 lg:hidden">
            <Filter size={15} /> {t("filters")}
            {activeFilterCount > 0 && <span className="rounded-full bg-gold px-1.5 py-0.5 text-[10px] font-bold text-white dark:text-[#1d1608]">{num(activeFilterCount, locale)}</span>}
          </button>
          <div className="text-sm text-muted">
            {loading && !data ? t("loading") : data ? (
              <>
                <span className="font-bold text-ink">{num(data.total, locale)}</span> {t("results")}
                {state.q && <span className="hidden sm:inline"> {l(`عن «${state.q}»`, `for “${state.q}”`)}</span>}
              </>
            ) : null}
            {loading && data && <Spinner size={14} className="ms-2 inline-block" />}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden items-center rounded-full border border-line bg-surface p-1 sm:flex">
            <Link to={`${to("/browse")}?${currentQueryForView()}`} className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-white dark:text-[#041817]" aria-current="page">
              <Grid2X2 size={14} /> {l("بطاقات", "Cards")}
            </Link>
            <Link to={`${to("/timeline")}${currentQueryForView() ? `?${currentQueryForView()}` : ""}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted transition hover:text-ink">
              <Clock3 size={14} /> {t("timeline")}
            </Link>
            <Link to={`${to("/map")}${currentQueryForView() ? `?${currentQueryForView()}` : ""}`} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-muted transition hover:text-ink">
              <MapIcon size={14} /> {t("map")}
            </Link>
          </div>
          <select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={state.sort} onChange={(e) => setSort(e.target.value)} aria-label={t("sort_by")}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>{l(s.ar, s.en)}</option>
            ))}
          </select>
          <button type="button" className="btn-icon h-10 w-10" onClick={toggleOrder} title={effectiveOrder === "asc" ? l("تصاعدي", "Ascending") : l("تنازلي", "Descending")} aria-label={l("عكس الترتيب", "Reverse order")}>
            {effectiveOrder === "asc" ? <ArrowUpAZ size={17} /> : <ArrowDownAZ size={17} />}
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectMode((v) => !v);
              setSelected(new Set());
            }}
            className={cn("btn-secondary btn-sm h-10", selectMode && "border-brand/60 bg-brand/10 text-brand")}
            title={l("تحديد متعدد لإجراءات جماعية", "Multi-select for bulk actions")}
          >
            <CheckSquare size={15} /> <span className="hidden sm:inline">{selectMode ? l("إلغاء التحديد", "Done selecting") : l("تحديد", "Select")}</span>
          </button>
        </div>
      </div>

      <div className="flex items-start gap-6">
        {/* Desktop sidebar */}
        <aside className="sticky top-[84px] hidden max-h-[calc(100vh-104px)] w-[292px] shrink-0 overflow-y-auto panel p-4 lg:block">
          <FiltersPanel facets={data?.facets} state={state} onToggle={toggleFilter} onSet={setParam} onClear={clearAll} onLogin={() => nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`)} />
        </aside>

        <div className="min-w-0 flex-1">
          <ActiveChips facets={data?.facets} state={state} onToggle={toggleFilter} onSet={setParam} onClear={clearAll} onRemoveQuery={() => setParam("q", "")} />
          {error && !data ? (
            <EmptyState title={t("error_generic")} description={error} action={<Button onClick={() => fetchData()}>{t("retry")}</Button>} />
          ) : loading && !data ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="panel overflow-hidden">
                  <div className="skeleton aspect-square rounded-none" />
                  <div className="space-y-2 p-4"><div className="skeleton h-5 w-3/4" /><div className="skeleton h-3 w-1/2" /><div className="skeleton h-8 w-full" /></div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Search size={26} />}
              title={l("لم نعثر على تسجيلات تطابق بحثك", "No recordings match your search")}
              description={l("جرّب تعديل كلمات البحث أو إزالة بعض عوامل التصفية للعودة إلى المكتبة كاملة.", "Try different search terms or remove some filters to return to the full library.")}
              action={<Button variant="secondary" onClick={clearAll}>{t("clear_all")}</Button>}
            />
          ) : (
            <>
              <motion.div layout className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <AnimatePresence mode="popLayout">
                  {items.map((tr, i) => (
                    <TrackCard key={tr.id} track={tr} queue={items} index={i} staff={staffMode || selectMode} selected={selected.has(tr.id)} onSelect={selectMode ? toggleSelect : undefined} onEdit={staffMode ? (tk) => nav(to(`/tracks/${tk.slug || tk.id}`)) : undefined} onChanged={() => fetchData()} />
                  ))}
                </AnimatePresence>
              </motion.div>
              <Pagination page={data.page} pages={data.pages} onChange={(p) => { setPage(p); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
              {data.like_fallback && (
                <p className="mt-4 rounded-2xl border border-warn/30 bg-warn/10 px-4 py-2.5 text-xs text-warn">{l("محرك البحث النصي غير متاح مؤقتاً؛ نعرض نتائج بالبحث البديل دون تعطيل التصفح.", "Full-text search is temporarily unavailable; showing fallback results without interrupting browsing.")}</p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Mobile/tablet filters drawer */}
      <Drawer open={filtersOpen} onClose={() => setFiltersOpen(false)} title={t("filters")} footer={<Button className="w-full" onClick={() => setFiltersOpen(false)}>{l(`عرض ${countPhrase(data?.total ?? 0, "ar", "result")}`, `Show ${countPhrase(data?.total ?? 0, "en", "result")}`)}</Button>}>
        <FiltersPanel facets={data?.facets} state={state} onToggle={toggleFilter} onSet={setParam} onClear={clearAll} onLogin={() => { setFiltersOpen(false); nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`); }} hideClear={false} />
      </Drawer>

      {selectMode && selectedIds.length > 0 && <BulkBar selectedIds={selectedIds} staff={staffMode} onClear={() => setSelected(new Set())} onChanged={() => { fetchData(); }} />}
    </div>
  );
}
