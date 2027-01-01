import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDownAZ,
  ArrowLeft,
  ArrowUpAZ,
  AudioLines,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileAudio,
  ImagePlus,
  Loader2,
  Mic2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  Wand2,
  X,
  XCircle,
} from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useStaffAuth, useToast } from "../../context/AppContexts";
import { del, errText, get, patch, post, qs, uploadWithProgress, type Track } from "../../lib/api";
import { formatBytes, formatDateTime, formatDuration, num, timeAgo, countPhrase, arCount } from "../../lib/format";
import { compactTags, mergeBulkResponses, postInChunks } from "../../lib/staffUtils";
import { Badge, Button, Cover, EmptyState, Field, Modal, PageLoader, StatusBadge, Tabs, cn } from "../../components/ui";
import { PerformersInput, PlaceInput, RecordingDateInput, TagsInput } from "../../components/inputs";
import { HadithRefsEditor, QuranRefsEditor, type HadithRef, type QuranRef } from "./StaffWidgets";
import {
  BulkActionBar,
  ColumnFilterRow,
  SelectAllCheckbox,
  SortableTh,
  TableFilterToggle,
  filterActive,
  parseDateFilter,
  useDebouncedValue,
  type ColumnFilterDef,
  type FilterCellDef,
} from "./StaffTable";
import { QuranRefs } from "../../components/QuranRefs";

const TRACK_SORTS = [
  { value: "upload_date", ar: "تاريخ الإضافة", en: "Upload date" },
  { value: "updated_at", ar: "آخر تحديث", en: "Last updated" },
  { value: "title", ar: "العنوان", en: "Title" },
  { value: "duration", ar: "المدة", en: "Duration" },
  { value: "plays", ar: "مرات التشغيل", en: "Plays" },
  { value: "version", ar: "الإصدار", en: "Version" },
  { value: "status", ar: "الحالة", en: "Status" },
  { value: "genre", ar: "التصنيف", en: "Genre" },
  { value: "performer", ar: "المؤدي", en: "Performer" },
];

function genreRootOf(genreId: string, genres: any[]): string | null {
  const byId = new Map<string, any>(genres.map((g: any) => [g.id, g]));
  let cur = byId.get(genreId);
  const seen = new Set<string>();
  while (cur && cur.parent_id && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parent_id);
  }
  return cur?.id || null;
}

// ---------------------------------------------------------------------------
// Track edit modal
// ---------------------------------------------------------------------------
function StaffTrackEditModal({ trackId, onClose, onSaved }: { trackId: string; onClose: () => void; onSaved: () => void }) {
  const { t, l, locale, to } = useI18n();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [track, setTrack] = useState<any | null>(null);
  const [options, setOptions] = useState<any | null>(null);
  const [surahs, setSurahs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [genreId, setGenreId] = useState("");
  const [performerNames, setPerformerNames] = useState<string[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [maqamat, setMaqamat] = useState<string[]>([]);
  const [lyricists, setLyricists] = useState("");
  const [recDate, setRecDate] = useState("");
  const [riwayaId, setRiwayaId] = useState("");
  const [quranRefs, setQuranRefs] = useState<QuranRef[]>([]);
  const [hadithBook, setHadithBook] = useState("");
  const [hadithRefs, setHadithRefs] = useState<HadithRef[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [remoteArt, setRemoteArt] = useState("");
  const [removeArt, setRemoveArt] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmTitle, setConfirmTitle] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const artInputRef = useRef<HTMLInputElement | null>(null);

  const applyTrack = (tr: any) => {
    setTrack(tr);
    setTitle(tr.title || "");
    setGenreId(tr.genre?.id || "");
    setPerformerNames((tr.performers || []).map((p: any) => p.name_ar));
    setPlaceName(tr.place ? (locale === "ar" ? tr.place.display_ar || tr.place.name_ar : tr.place.display_en || tr.place.name_ar) : "");
    setMaqamat(tr.maqamat || []);
    setLyricists((tr.lyricists || []).join("، "));
    const rec = tr.recording || {};
    setRecDate(rec.year ? `${String(rec.year).padStart(4, "0")}${rec.precision !== "year" && rec.month ? `-${String(rec.month).padStart(2, "0")}` : ""}${rec.precision === "day" && rec.day ? `-${String(rec.day).padStart(2, "0")}` : ""}` : "");
    setRiwayaId(tr.riwaya?.id || "hafs");
    setQuranRefs(tr.quran_refs || []);
    setHadithBook(tr.hadith_book || "");
    setHadithRefs(tr.hadith_refs || []);
    setTags(tr.tags || []);
    setRemoteArt("");
    setRemoveArt(false);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tr, opt, sr] = await Promise.all([get(`/api/staff/tracks/${trackId}`), get("/api/options"), get("/api/surahs").catch(() => ({ surahs: [] }))]);
      applyTrack(tr.track);
      setOptions(opt);
      setSurahs(sr.surahs || []);
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setLoading(false);
    }
  }, [trackId, locale]);
  useEffect(() => {
    load();
  }, [load]);

  const root = genreRootOf(genreId, options?.genres || []);
  const isQuran = root === "recitations";
  const isHadith = root === "hadith";
  const isLyricist = root === "nasheeds" || root === "hidaa";
  const maqamatAll: any[] = options?.maqamat || [];
  const riwayat: any[] = options?.riwayat || [];
  const toggleMaqam = (m: string) => setMaqamat((p) => (p.includes(m) ? p.filter((x) => x !== m) : [...p, m]));

  const save = async () => {
    setError(null);
    if (!track) return;
    const payload: any = {
      title: title.trim(), genre_id: genreId, performer_names: performerNames, place_name: placeName.trim(), maqamat,
      lyricists: isLyricist ? lyricists.split(/[,،]/).map((s) => s.trim()).filter(Boolean) : [],
      custom_tags: tags, recording_date: recDate.trim(),
    };
    if (isQuran) { payload.riwaya_id = riwayaId; payload.quran_refs = quranRefs; }
    if (isHadith) { payload.hadith_book = hadithBook.trim(); payload.hadith_refs = hadithRefs; }
    if (removeArt) payload.remove_artwork = true;
    if (remoteArt.trim()) payload.artwork_remote_url = remoteArt.trim();
    setBusy("save");
    try {
      const d = await patch(`/api/staff/tracks/${trackId}`, payload);
      const bumped = d.change?.bumped;
      toast(bumped ? l(`حُفظت البيانات وأُعيد وسم الملف الرئيسي وتوقيعه — الإصدار الآن v${d.change.version} (+1). أُبطلت نسخ التنزيل.`, `Saved; master re-tagged and re-signed — now v${d.change.version} (+1). Download copies invalidated.`) : l("حُفظت البيانات. لم تتغير الحقول الموقّعة فلم يزد الإصدار.", "Saved. No signed field changed, so the version did not increment."), "success");
      applyTrack(d.track);
      onSaved();
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setBusy(null);
    }
  };

  const uploadArtworkFile = async (file: File) => {
    setBusy("art");
    try {
      const form = new FormData();
      form.append("file", file);
      const d = await uploadWithProgress(`/api/staff/tracks/${trackId}/artwork`, form);
      toast(d.change?.bumped ? l(`استُبدل الغلاف وأُعيد توقيع الرئيسي — الإصدار الآن v${d.change.version} (+1).`, `Artwork replaced and master re-signed — now v${d.change.version} (+1).`) : l("استُبدل الغلاف دون تغيير في الإصدار.", "Artwork replaced with no version change."), "success");
      applyTrack(d.track);
      onSaved();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const runAction = async (action: "publish" | "unpublish" | "generate-lyrics" | "retag") => {
    setBusy(action);
    try {
      const d = await post(`/api/staff/tracks/${trackId}/${action}`, {});
      if (d.track) applyTrack(d.track);
      toast(action === "publish" ? l("نُشر التسجيل وأصبح متاحاً للعامة.", "Track published.") : action === "unpublish" ? l("أُلغي النشر؛ التسجيل الآن مسودة للفريق فقط.", "Unpublished; now a staff-only draft.") : action === "retag" ? l("أُعيد وسم الملف الرئيسي وتحديث التوقيع دون زيادة الإصدار.", "Master re-tagged and signature refreshed; version unchanged.") : l("أُضيف توليد الكلمات إلى قائمة المهام.", "Lyrics generation queued."), "success");
      onSaved();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const permanentDelete = async () => {
    if (!track) return;
    if (confirmTitle.trim() !== track.title) {
      toast(l("اكتب عنوان التسجيل مطابقاً تماماً للتأكيد.", "Type the exact track title to confirm."), "info");
      return;
    }
    setBusy("delete");
    try {
      await del(`/api/staff/tracks/${trackId}`, { confirm_title: confirmTitle.trim() });
      toast(l("حُذف التسجيل نهائياً مع ملفاته الرئيسية والمشتقة والإشارات المكتبية. بقي سجل الإثبات غير القابل للتعديل.", "Track permanently deleted with its master, derived media and library references. The immutable provenance registry was retained."), "success");
      setDeleteOpen(false);
      onSaved();
      onClose();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open onClose={onClose} title={loading && !track ? l("تعديل التسجيل", "Edit recording") : l(`تعديل التسجيل — v${num(track?.version || 1, locale)}`, `Edit recording — v${track?.version || 1}`)} size="full">
      {loading && !track ? (
        <div className="grid place-items-center py-16"><Loader2 className="animate-spin text-brand" /></div>
      ) : !track ? (
        <p className="p-6 text-center text-sm text-danger">{error}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          {/* Form */}
          <div className="space-y-4">
            {error && <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertTriangle size={15} className="mt-1 shrink-0" /> {error}</p>}
            <div className="rounded-2xl border border-line/70 bg-bg/35 p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={track.status} staff />
                <Badge tone="gold">v{num(track.version, locale)}</Badge>
                <span className="text-xs text-muted">{l("النوع", "Type")}: {track.format || "—"} • {formatBytes(track.file_size, locale)} • {formatDuration(track.duration_sec, locale)}</span>
              </div>
              {track.failure_reason && <p className="mt-2 rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger">{l("سبب الفشل", "Failure reason")}: <span className="font-mono ltr">{track.failure_reason}</span></p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {track.status === "DRAFT" && <Button size="sm" onClick={() => runAction("publish")} loading={busy === "publish"} icon={<Send size={14} />}>{l("نشر", "Publish")}</Button>}
                {track.status === "READY" && <Button size="sm" variant="secondary" onClick={() => runAction("unpublish")} loading={busy === "unpublish"} icon={<XCircle size={14} />}>{l("إلغاء النشر", "Unpublish")}</Button>}
                {(track.status === "READY" || track.status === "DRAFT") && <Button size="sm" variant="secondary" onClick={() => runAction("generate-lyrics")} loading={busy === "generate-lyrics"} disabled={track.lyrics_status === "APPROVED"} icon={<Wand2 size={14} />}>{l("توليد كلمات", "Generate lyrics")}</Button>}
                {track.master_available && <Button size="sm" variant="secondary" onClick={() => runAction("retag")} loading={busy === "retag"} icon={<RefreshCw size={14} />}>{l("إعادة وسم", "Re-tag")}</Button>}
                <Link to={to(`/staff/lyrics/${trackId}`)} className="btn-secondary btn-sm"><Mic2 size={14} /> {l("محرر الكلمات", "Lyrics editor")}</Link>
                <Link to={to(`/tracks/${track.slug || track.id}`)} className="btn-ghost btn-sm"><ExternalLink size={14} /> {l("صفحة التسجيل", "Track page")}</Link>
              </div>
            </div>
            <Field label={l("العنوان (بالعربية)", "Title (Arabic)")} required>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={l("نوع التسجيل", "Recording type")} required>
                <select className="input" value={genreId} onChange={(e) => setGenreId(e.target.value)}>
                  {(options?.genres || []).map((g: any) => <option key={g.id} value={g.id}>{locale === "ar" ? g.name_ar : g.name_en || g.name_ar}</option>)}
                </select>
              </Field>
              <Field group label={l("مكان التسجيل", "Recording place")}>
                <PlaceInput value={placeName} onChange={setPlaceName} options={options?.places || []} />
              </Field>
            </div>
            <Field group label={l("المؤدون (بالترتيب)", "Performers (ordered)")}>
              <PerformersInput value={performerNames} onChange={setPerformerNames} options={options?.performers || []} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field group label={l("تاريخ التسجيل", "Recording date")}>
                <RecordingDateInput value={recDate} onChange={setRecDate} locale={locale} />
              </Field>
              <Field label={l("المقامات", "Maqamat")}>
                <div className="flex flex-wrap gap-1.5">
                  {maqamatAll.map((m: any) => <button key={m.name_ar} type="button" onClick={() => toggleMaqam(m.name_ar)} className={cn("chip py-1.5 transition", maqamat.includes(m.name_ar) && "chip-active")}>{m.name_ar}</button>)}
                </div>
              </Field>
            </div>
            {isQuran && (
              <>
                <Field label={l("الرواية (اختيارية — افتراضياً حفص)", "Riwaya (optional — defaults to Hafs)")}>
                  <select className="input" value={riwayaId} onChange={(e) => setRiwayaId(e.target.value)}>
                    <option value="hafs">{l("حفص عن عاصم", "Hafs")}</option>
                    {riwayat.filter((r: any) => r.id !== "hafs").map((r: any) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                  </select>
                </Field>
                <Field label={l("مجموعات السور والآيات (اختيارية)", "Surah/ayah sets (optional)")}>
                  <QuranRefsEditor value={quranRefs} onChange={setQuranRefs} surahs={surahs} allowEmpty />
                </Field>
                {quranRefs.length > 0 && <div className="rounded-xl bg-brand/[0.06] px-3 py-2.5"><QuranRefs refs={quranRefs} surahs={surahs} /></div>}
              </>
            )}
            {isHadith && (
              <>
                <Field label={l("كتاب الحديث (اختياري)", "Hadith book (optional)")}><input className="input" value={hadithBook} onChange={(e) => setHadithBook(e.target.value)} maxLength={200} /></Field>
                <Field label={l("الفصول والأرقام (اختيارية)", "Chapters and numbers (optional)")}><HadithRefsEditor value={hadithRefs} onChange={setHadithRefs} allowEmpty /></Field>
              </>
            )}
            {isLyricist && <Field label={l("كاتب الكلمات", "Lyricist")}><input className="input" value={lyricists} onChange={(e) => setLyricists(e.target.value)} /></Field>}
            <Field group label={l("الوسوم المخصصة (بيانات منصة)", "Custom tags (platform data)")}>
              <TagsInput value={tags} onChange={setTags} />
            </Field>
            <div className="rounded-2xl border border-line/70 bg-bg/35 p-3.5">
              <div className="mb-2 text-xs font-bold text-muted">{l("الغلاف", "Artwork")}</div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl border border-line bg-surface2">
                  {track.artwork_url && !removeArt ? <img src={track.artwork_url} alt="" className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center text-muted"><ImagePlus size={20} /></div>}
                </div>
                <div className="min-w-[200px] flex-1 space-y-2">
                  <input className="input ltr text-xs" dir="ltr" value={remoteArt} onChange={(e) => { setRemoteArt(e.target.value); if (e.target.value) setRemoveArt(false); }} placeholder={l("أو رابط HTTPS لصورة غلاف بديلة…", "Or an HTTPS URL for replacement artwork…")} />
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => artInputRef.current?.click()} disabled={!!busy}>{busy === "art" ? <Loader2 size={14} className="animate-spin" /> : <ImagePlus size={14} />} {l("رفع صورة غلاف (فوري)", "Upload artwork (immediate)")}</button>
                    {track.artwork_url && <label className="flex cursor-pointer items-center gap-1.5 text-xs"><input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-danger))]" checked={removeArt} onChange={(e) => { setRemoveArt(e.target.checked); if (e.target.checked) setRemoteArt(""); }} /> {l("إزالة الغلاف عند الحفظ", "Remove artwork on save")}</label>}
                    <input ref={artInputRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadArtworkFile(f); e.currentTarget.value = ""; }} />
                  </div>
                </div>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-muted">{l("الغلاف جزء من الحمولة الموقّعة: أي تغيّر في صورته يعيد وسم الرئيسي وتوقيعه ويزيد الإصدار بمقدار 1. الرفع الفوري إجراء منفصل عن حفظ النموذج.", "Artwork is part of the signed payload: any byte change re-tags/re-signs the master and increments the version by 1. Immediate upload is a separate action from saving this form.")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
              <Button onClick={save} loading={busy === "save"} disabled={!!busy} icon={<Save size={16} />}>{l("حفظ بيانات التسجيل", "Save track metadata")}</Button>
              <Button variant="secondary" onClick={onClose} disabled={!!busy}>{t("cancel")}</Button>
              <span className="text-[11px] text-muted">{l("الحفظ بدون تغيير في الحمولة الموقّعة لا يزيد الإصدار.", "Saving without a change to the signed payload does not increment the version.")}</span>
            </div>
          </div>

          {/* Technical panel */}
          <div className="space-y-4">
            <div className="rounded-2xl border border-line/70 bg-bg/35 p-4">
              <h3 className="text-sm font-bold">{l("معلومات الملف والتوقيع", "File & signature facts")}</h3>
              <dl className="mt-2 space-y-2 text-xs">
                <div><dt className="font-bold text-muted">{l("بصمة المحتوى", "Content fingerprint")}</dt><dd className="break-all font-mono text-[10px] leading-5 ltr">{track.content_fingerprint || "—"}</dd></div>
                <div><dt className="font-bold text-muted">{l("البصمة الصوتية", "Acoustic fingerprint")}</dt><dd className="break-all font-mono text-[10px] leading-5 ltr">{track.acoustic_fingerprint || "—"}</dd></div>
                <div><dt className="font-bold text-muted">{l("طلب الرفع", "Upload request")}</dt><dd className="font-mono text-[11px]">{track.upload_id ? <Link to={`/staff/uploads/${track.upload_id}`} className="link ltr">{track.upload_id}</Link> : "—"}</dd></div>
                <div><dt className="font-bold text-muted">{l("آخر معالجة", "Processed at")}</dt><dd>{track.processed_at ? formatDateTime(track.processed_at, locale) : "—"}</dd></div>
              </dl>
            </div>
            {(track.versions || []).length > 0 && (
              <div className="rounded-2xl border border-line/70 bg-bg/35 p-4">
                <h3 className="text-sm font-bold">{l("سجل الإصدارات", "Version history")}</h3>
                <ul className="mt-2 space-y-1.5">
                  {track.versions.slice(0, 12).map((v: any, i: number) => (
                    <li key={i} className="flex items-start gap-2 text-xs"><span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 font-bold text-gold">v{num(v.version, locale)}</span><span className="min-w-0 flex-1 leading-6 text-ink/80">{v.summary || v.change_kind}</span><span className="shrink-0 text-[10px] text-muted">{timeAgo(v.created_at, locale)}</span></li>
                  ))}
                </ul>
              </div>
            )}
            {track.staff_lyrics && (
              <div className="rounded-2xl border border-line/70 bg-bg/35 p-4 text-xs leading-6">
                <div className="font-bold">{l("الكلمات المتزامنة", "Synchronized lyrics")}: {track.staff_lyrics.status === "APPROVED" ? l("معتمدة ومضمّنة (v" + track.version + ")", "Approved & embedded (v" + track.version + ")") : l("مسودة", "Draft")}</div>
                <div className="text-muted">{countPhrase(track.staff_lyrics.segment_count, locale, "segment")}{track.staff_lyrics.confidence != null ? ` • ${l("الثقة", "Confidence")} ${num(Math.round(track.staff_lyrics.confidence * 100), locale)}%` : ""}</div>
              </div>
            )}
            {staff?.role === "ADMIN" && (
              <div className="rounded-2xl border border-danger/35 bg-danger/[0.04] p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-danger"><AlertTriangle size={16} /> {l("حذف نهائي (للمدير فقط)", "Permanent deletion (Admin only)")}</h3>
                <p className="mt-1.5 text-[11px] leading-6 text-muted">{l("يحذف التسجيل وملفه الرئيسي ونسخ البث والصوت المصغّر والغلاف ونسخ التنزيل والإشارات في المفضلة والقوائم والتقييمات والتصحيحات. يبقى سجل الإثبات غير القابل للتعديل.", "Deletes the track, master, streaming renditions, waveform, artwork, download copies, favorites, playlist and library references, ratings and corrections. The immutable provenance registry remains.")}</p>
                <Button variant="danger" size="sm" className="mt-2.5" onClick={() => setDeleteOpen(true)} icon={<Trash2 size={14} />}>{l("حذف التسجيل نهائياً…", "Permanently delete track…")}</Button>
              </div>
            )}
          </div>
        </div>
      )}
      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title={l("تأكيد الحذف النهائي", "Confirm permanent deletion")} size="sm" footer={<><Button variant="secondary" onClick={() => setDeleteOpen(false)}>{t("cancel")}</Button><Button variant="danger" onClick={permanentDelete} loading={busy === "delete"} disabled={confirmTitle.trim() !== (track?.title || "")} icon={<Trash2 size={15} />}>{l("حذف نهائياً", "Delete permanently")}</Button></>}>
        <p className="text-sm leading-7 text-muted">{l("اكتب عنوان التسجيل التالي بالضبط لتأكيد الحذف النهائي الذي لا يمكن التراجع عنه:", "Type the following track title exactly to confirm irreversible permanent deletion:")}</p>
        <div className="mt-2 rounded-2xl bg-surface2 px-3.5 py-2.5 text-center font-display text-lg font-bold">{track?.title}</div>
        <input className="input mt-3" value={confirmTitle} onChange={(e) => setConfirmTitle(e.target.value)} placeholder={l("اكتب العنوان هنا…", "Type the title here…")} autoFocus />
      </Modal>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Bulk metadata editor
// ---------------------------------------------------------------------------
function BulkTrackEditModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [options, setOptions] = useState<any | null>(null);
  const [genreId, setGenreId] = useState("");
  const [placeId, setPlaceId] = useState("");
  const [addPerformers, setAddPerformers] = useState<string[]>([]);
  const [removePerformers, setRemovePerformers] = useState<string[]>([]);
  const [addMaqamat, setAddMaqamat] = useState<string[]>([]);
  const [removeMaqamat, setRemoveMaqamat] = useState<string[]>([]);
  const [addTags, setAddTags] = useState<string[]>([]);
  const [removeTags, setRemoveTags] = useState<string[]>([]);
  const [recDate, setRecDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get("/api/options").then(setOptions).catch(() => undefined);
  }, []);

  const toggleMaqam = (list: string[], setList: (v: string[]) => void, name: string) => {
    setList(list.includes(name) ? list.filter((x) => x !== name) : [...list, name]);
  };

  const save = async () => {
    setError(null);
    const fields: Record<string, any> = {};
    if (genreId) fields.genre_id = genreId;
    if (placeId === "__clear__") fields.place_id = null;
    else if (placeId) fields.place_id = placeId;
    if (addPerformers.length) fields.add_performer_names = addPerformers;
    if (removePerformers.length) fields.remove_performer_names = removePerformers;
    if (addMaqamat.length) fields.add_maqamat = addMaqamat;
    if (removeMaqamat.length) fields.remove_maqamat = removeMaqamat;
    if (addTags.length) fields.add_tags = addTags;
    if (removeTags.length) fields.remove_tags = removeTags;
    if (recDate.trim()) fields.recording_date = recDate.trim();
    if (!Object.keys(fields).length) {
      setError(l("اختر حقلاً واحداً على الأقل للتعديل الجماعي.", "Choose at least one field to bulk edit."));
      return;
    }
    setBusy(true);
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/tracks/bulk", ids, { action: "edit", fields }, 100));
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      toast(
        l(
          `عُدّلت بيانات ${arCount(d.changed, "recording")}.${failed ? ` فشل ${num(failed, locale)}.` : ""}`,
          `Updated metadata for ${countPhrase(d.changed, "en", "recording")}.${failed ? ` ${failed} failed.` : ""}`,
        ),
        failed ? "info" : "success",
      );
      onDone();
      onClose();
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setBusy(false);
    }
  };

  const maqamatAll: any[] = options?.maqamat || [];
  return (
    <Modal
      open
      onClose={onClose}
      title={l(`تعديل بيانات المحدد (${num(ids.length, locale)})`, `Bulk edit selected (${ids.length})`)}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>{t("cancel")}</Button>
          <Button onClick={save} loading={busy} icon={<Save size={16} />}>{l("تطبيق التعديل", "Apply changes")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertTriangle size={15} className="mt-1 shrink-0" /> {error}</p>}
        <p className="text-xs leading-6 text-muted">{l("اترك أي حقل فارغاً لعدم تغييره. الحقول الموقّعة المعدّلة تعيد وسم الملف الرئيسي وتوقيعه وترفع الإصدار بمقدار 1.", "Leave any field empty to keep it unchanged. Edited signed fields re-tag and re-sign the master and increment its version by 1.")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={l("نوع التسجيل", "Recording type")}>
            <select className="input" value={genreId} onChange={(e) => setGenreId(e.target.value)}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              {(options?.genres || []).map((g: any) => <option key={g.id} value={g.id}>{locale === "ar" ? g.name_ar : g.name_en || g.name_ar}</option>)}
            </select>
          </Field>
          <Field label={l("مكان التسجيل", "Recording place")}>
            <select className="input" value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              <option value="__clear__">{l("إزالة المكان", "Clear place")}</option>
              {(options?.places || []).map((p: any) => <option key={p.id} value={p.id}>{locale === "ar" ? p.display_ar || p.name_ar : p.display_en || p.name_ar}</option>)}
            </select>
          </Field>
        </div>
        <Field group label={l("إضافة مؤدين", "Add performers")}>
          <PerformersInput value={addPerformers} onChange={setAddPerformers} options={options?.performers || []} />
        </Field>
        <Field group label={l("إزالة مؤدين (اكتب أسماءهم كما هي)", "Remove performers (type exact names)")}>
          <TagsInput value={removePerformers} onChange={setRemovePerformers} placeholder={l("اسم المؤدي ثم Enter…", "Performer name then Enter…")} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={l("إضافة مقامات", "Add maqamat")}>
            <div className="flex flex-wrap gap-1.5">
              {maqamatAll.map((m: any) => (
                <button key={m.name_ar} type="button" onClick={() => toggleMaqam(addMaqamat, setAddMaqamat, m.name_ar)} className={cn("chip py-1.5 transition", addMaqamat.includes(m.name_ar) && "chip-active")}>{m.name_ar}</button>
              ))}
            </div>
          </Field>
          <Field label={l("إزالة مقامات", "Remove maqamat")}>
            <div className="flex flex-wrap gap-1.5">
              {maqamatAll.map((m: any) => (
                <button key={m.name_ar} type="button" onClick={() => toggleMaqam(removeMaqamat, setRemoveMaqamat, m.name_ar)} className={cn("chip py-1.5 transition", removeMaqamat.includes(m.name_ar) && "chip-active")}>{m.name_ar}</button>
              ))}
            </div>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field group label={l("إضافة وسوم", "Add tags")}>
            <TagsInput value={addTags} onChange={setAddTags} placeholder={l("وسم ثم Enter…", "Tag then Enter…")} />
          </Field>
          <Field group label={l("إزالة وسوم (اكتبها كما هي)", "Remove tags (exact text)")}>
            <TagsInput value={removeTags} onChange={setRemoveTags} placeholder={l("وسم ثم Enter…", "Tag then Enter…")} />
          </Field>
        </div>
        <Field group label={l("تاريخ التسجيل (فارغ = بدون تغيير)", "Recording date (empty = no change)")}>
          <RecordingDateInput value={recDate} onChange={setRecDate} locale={locale} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Tracks management page
// ---------------------------------------------------------------------------
export function StaffTracksPage() {
  const { t, l, locale, to } = useI18n();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState(sp.get("status") || "ALL");
  const [page, setPage] = useState(1);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("upload_date");
  const [order, setOrder] = useState("desc");
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [showFilters, setShowFilters] = useState(false);
  const [options, setOptions] = useState<any | null>(null);
  const [selectingAll, setSelectingAll] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState("");
  const editId = sp.get("edit");
  const qTimer = useRef<number | null>(null);
  const debouncedFilters = useDebouncedValue(filters, 300);

  useEffect(() => {
    if (qTimer.current) window.clearTimeout(qTimer.current);
    qTimer.current = window.setTimeout(() => { setQ(qInput.trim()); setPage(1); }, 350);
    return () => { if (qTimer.current) window.clearTimeout(qTimer.current); };
  }, [qInput]);
  useEffect(() => {
    get("/api/options").then(setOptions).catch(() => undefined);
  }, []);

  // Filter criteria (status tab, global search, column filters) — changing any of them clears the selection.
  const filterParams = useMemo(() => {
    const f = debouncedFilters;
    const params: Record<string, any> = {
      status,
      q,
      title: (f.title || "").trim(),
      version: (f.version || "").trim(),
      genre_id: f.genre || "",
      performer_id: f.performer || "",
      duration: (f.duration || "").trim(),
      plays: (f.plays || "").trim(),
    };
    const range = parseDateFilter(f.updated || "");
    if (range?.from) params.updated_from = range.from.toISOString();
    if (range?.to) params.updated_to = range.to.toISOString();
    return params;
  }, [status, q, debouncedFilters]);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const d = await get(`/api/staff/tracks${qs({ ...filterParams, sort, order, page, per_page: 20 })}`);
      setData(d);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [filterParams, sort, order, page, toast, locale]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    setSelected(new Set());
  }, [filterParams]);

  // Light polling while any visible track is processing.
  useEffect(() => {
    if (!data?.items?.some((i: any) => i.status === "PROCESSING")) return;
    const tm = window.setInterval(() => load(true), 6000);
    return () => window.clearInterval(tm);
  }, [data, load]);

  const openEdit = (id: string) => {
    const next = new URLSearchParams(sp);
    next.set("edit", id);
    setSp(next, { replace: true });
  };
  const closeEdit = () => {
    const next = new URLSearchParams(sp);
    next.delete("edit");
    setSp(next, { replace: true });
    load(true);
  };
  const changeStatus = (v: string) => {
    setStatus(v);
    setPage(1);
    const next = new URLSearchParams(sp);
    next.delete("edit");
    if (v === "ALL") next.delete("status"); else next.set("status", v);
    setSp(next, { replace: true });
  };

  const selectedIds = Array.from(selected);
  type BulkAction = "publish" | "unpublish" | "edit" | "delete_failed" | "retag" | "generate_lyrics" | "delete";
  const bulk = async (action: BulkAction, extra: Record<string, any> = {}) => {
    if (!selectedIds.length) return;
    if (action === "delete_failed" && !window.confirm(l(`حذف ${countPhrase(selectedIds.length, "ar", "recording")} فاشلاً نهائياً؟`, `Permanently delete ${countPhrase(selectedIds.length, "en", "recording")}?`))) return;
    if (action === "delete" && !extra.confirm) return;
    setBusy(action);
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/tracks/bulk", selectedIds, { action, ...extra }, 100));
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      const count = action === "delete" || action === "delete_failed" ? (d.deleted ?? d.changed ?? 0) : (d.changed ?? 0);
      const labelAr = action === "delete" ? "حُذف" : action === "delete_failed" ? "حُذف" : action === "retag" ? "أُعيد وسم" : action === "generate_lyrics" ? "أُضيف توليد كلمات" : action === "publish" ? "نُشر" : action === "unpublish" ? "أُلغي نشر" : "عُدّل";
      const labelEn = action === "delete" ? "Deleted" : action === "delete_failed" ? "Deleted" : action === "retag" ? "Re-tagged" : action === "generate_lyrics" ? "Queued lyrics for" : action === "publish" ? "Published" : action === "unpublish" ? "Unpublished" : "Updated";
      const failedSuffixAr = failed ? ` فشل ${num(failed, locale)}.` : "";
      const failedSuffixEn = failed ? ` ${failed} failed.` : "";
      toast(
        action === "delete" || action === "delete_failed"
          ? l(`${labelAr} ${arCount(count, "recording")}.${failedSuffixAr}`, `${labelEn} ${countPhrase(count, "en", "recording")}.${failedSuffixEn}`)
          : l(`${labelAr} ${arCount(count, "recording")}.${failedSuffixAr}`, `${labelEn} ${countPhrase(count, "en", "recording")}.${failedSuffixEn}`),
        failed ? "info" : "success",
      );
      setSelected(new Set());
      setBulkDeleteOpen(false);
      setBulkDeleteConfirm("");
      load();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const rebuildSearch = async () => {
    setBusy("search");
    try {
      const d = await post("/api/staff/search/rebuild", {});
      toast(l(`أُعيد بناء الفهرس: ${arCount(d.indexed, "recording")} (READY + DRAFT).`, `Catalog rebuilt: ${countPhrase(d.indexed, "en", "recording")} indexed (READY + DRAFT).`), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };
  const retagAll = async () => {
    if (!window.confirm(l("إعادة وسم جميع الملفات الرئيسية وتحديث توقيعاتها دون زيادة الإصدارات؟", "Re-tag all masters and refresh signatures without version increments?"))) return;
    setBusy("retag");
    try {
      const d = await post("/api/staff/tracks/retag-all", {});
      toast(l(`أُضيفت إعادة وسم ${arCount(d.tracks, "recording")} إلى المهام (رقم ${d.job_id}).`, `Queued re-tag for ${countPhrase(d.tracks, "en", "recording")} (job ${d.job_id}).`), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };
  const rowAction = async (track: Track, action: "publish" | "unpublish" | "retag" | "generate-lyrics") => {
    setBusy(`${action}-${track.id}`);
    try {
      await post(`/api/staff/tracks/${track.id}/${action}`, {});
      toast(action === "publish" ? l("نُشر التسجيل.", "Track published.") : action === "unpublish" ? l("أُلغي النشر؛ أصبح مسودة للفريق فقط.", "Unpublished; now staff-only draft.") : action === "retag" ? l("أُعيد وسم الملف الرئيسي دون زيادة الإصدار.", "Master re-tagged without version bump.") : l("أُضيف توليد الكلمات إلى قائمة المهام.", "Lyrics generation queued."), "success");
      load(true);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const items: Track[] = data?.items || [];
  const counts = data?.counts || {};
  const tabs = [
    { id: "ALL", label: l("الكل", "All"), count: counts.ALL || 0 },
    { id: "READY", label: l("منشورة", "Published"), count: counts.READY || 0 },
    { id: "DRAFT", label: l("مسودات", "Drafts"), count: counts.DRAFT || 0 },
    { id: "PROCESSING", label: l("قيد المعالجة", "Processing"), count: counts.PROCESSING || 0 },
    { id: "FAILED", label: l("فاشلة", "Failed"), count: counts.FAILED || 0 },
  ];
  const effectiveOrder: "asc" | "desc" = order === "asc" ? "asc" : "desc";
  const totalMatching = typeof data?.total === "number" ? data.total : items.length;
  const allChecked = items.length > 0 && items.every((i) => selected.has(i.id));
  const someChecked = selected.size > 0 && !allChecked;
  const allMatchingSelected = totalMatching > 0 && selected.size >= totalMatching && allChecked;
  const selectedFailed = items.filter((i) => selected.has(i.id) && i.status === "FAILED").length;
  const sortByHeader = (key: string) => {
    if (sort === key) setOrder(order === "asc" ? "desc" : "asc");
    else {
      setSort(key);
      setOrder(key === "title" || key === "status" ? "asc" : "desc");
    }
    setPage(1);
  };

  // Per-column filters: one control per column, composite columns stack their sub-filters.
  const numberHint = l("أمثلة: 3 أو >3 أو >=3 أو <3 أو 1-5، وللمدة 5:30", "Examples: 3, >3, >=3, <3, 1-5; duration accepts 5:30");
  const dateHint = l("YYYY-MM-DD أو >=YYYY-MM-DD أو <=YYYY-MM-DD أو A..B (الشهر والسنة مسموحان)", "YYYY-MM-DD, >=YYYY-MM-DD, <=YYYY-MM-DD or A..B (month/year allowed)");
  const trackFilterDefs: Record<string, ColumnFilterDef<Track>> = {
    title: { key: "title", type: "text", label: l("تصفية بالعنوان أو المعرّف", "Filter by title or ID"), placeholder: l("العنوان/المعرّف", "Title / ID"), values: (tr) => [tr.title, tr.id, tr.slug] },
    status: {
      key: "status",
      type: "select",
      label: l("تصفية بالحالة", "Filter by status"),
      inactiveValue: "ALL",
      options: [
        { value: "ALL", label: l("كل الحالات", "All statuses") },
        { value: "READY", label: l("منشورة", "Published") },
        { value: "DRAFT", label: l("مسودات", "Drafts") },
        { value: "PROCESSING", label: l("قيد المعالجة", "Processing") },
        { value: "FAILED", label: l("فاشلة", "Failed") },
      ],
      values: (tr) => tr.status,
    },
    version: { key: "version", type: "number", label: l("تصفية بالإصدار", "Filter by version"), placeholder: "≥ 2", title: numberHint, values: (tr) => tr.version },
    genre: {
      key: "genre",
      type: "select",
      label: l("تصفية بالتصنيف", "Filter by genre"),
      options: [
        { value: "", label: l("كل التصنيفات", "All genres") },
        ...(options?.genres || []).map((g: any) => ({ value: String(g.id), label: locale === "ar" ? g.name_ar : g.name_en || g.name_ar })),
      ],
      values: (tr) => tr.genre?.id,
    },
    performer: {
      key: "performer",
      type: "select",
      label: l("تصفية بالمؤدي", "Filter by performer"),
      options: [
        { value: "", label: l("كل المؤدين", "All performers") },
        ...(options?.performers || []).map((p: any) => ({ value: String(p.id), label: p.name_ar })),
      ],
      values: (tr) => (tr.performers || []).map((p) => p.id),
    },
    duration: { key: "duration", type: "number", label: l("تصفية بالمدة (ثوانٍ أو د:ث)", "Filter by duration (seconds or m:ss)"), placeholder: l("ث أو 5:30", "sec or 5:30"), title: numberHint, values: (tr) => tr.duration_sec },
    plays: { key: "plays", type: "number", label: l("تصفية بعدد التشغيل", "Filter by plays"), placeholder: "≥ 100", title: numberHint, values: (tr) => tr.play_count },
    updated: { key: "updated", type: "date", label: l("تصفية بتاريخ التحديث", "Filter by updated date"), placeholder: "YYYY-MM-DD", title: dateHint, values: (tr) => tr.updated_at },
  };
  const trackFilterCells: FilterCellDef[] = [
    trackFilterDefs.title,
    [trackFilterDefs.status, trackFilterDefs.version],
    [trackFilterDefs.genre, trackFilterDefs.performer],
    [trackFilterDefs.duration, trackFilterDefs.plays],
    trackFilterDefs.updated,
    null,
  ];
  const trackFilterValues: Record<string, string> = { ...filters, status };
  const activeFilterCount = Object.values(trackFilterDefs).filter((def) => filterActive(def, trackFilterValues[def.key])).length;
  const changeFilter = (key: string, value: string) => {
    if (key === "status") {
      changeStatus(value);
      return;
    }
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };
  const clearFilters = () => {
    setFilters({});
    if (status !== "ALL") changeStatus("ALL");
    setPage(1);
  };
  const selectAllMatching = async () => {
    if (selectingAll) return;
    setSelectingAll(true);
    try {
      const d = await get(`/api/staff/tracks${qs({ ...filterParams, include_ids: 1, page: 1, per_page: 1 })}`);
      setSelected(new Set<string>(d.ids || []));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setSelectingAll(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">{l("إدارة التسجيلات", "Track management")}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-7 text-muted">{l("ابحث في كل التسجيلات بأي حالة، عدّل بيانات التسجيل والوسوم، انشر أو ألغِ النشر، أعد الوسم، أو أعد بناء فهرس البحث. كل تعديل موقّع يزيد الإصدار بمقدار 1.", "Search all tracks in every status, edit track metadata and tags, publish or unpublish, re-tag, or rebuild the search catalog. Every signed edit increments the version by 1.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={to("/staff/add")} className="btn-primary btn-sm"><Plus size={15} /> {l("إضافة تسجيلات", "Add tracks")}</Link>
          <Button size="sm" variant="secondary" onClick={rebuildSearch} loading={busy === "search"} icon={<RefreshCw size={15} />}>{l("إعادة بناء البحث", "Rebuild search")}</Button>
          <Button size="sm" variant="secondary" onClick={retagAll} loading={busy === "retag"} icon={<ShieldCheck size={15} />}>{l("إعادة وسم الكل", "Re-tag all")}</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs tabs={tabs} value={status} onChange={changeStatus} />
        <div className="flex flex-wrap items-center gap-2">
          {showFilters && (
            <div className="relative min-w-[200px]">
              <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
              <input value={qInput} onChange={(e) => setQInput(e.target.value)} className="input h-10 rounded-full ps-9 text-sm" placeholder={l("ابحث بالعنوان أو المؤدي أو المعرّف…", "Search title, performer or ID…")} />
            </div>
          )}
          <select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} aria-label={t("sort_by")}>
            {TRACK_SORTS.map((s) => <option key={s.value} value={s.value}>{l(s.ar, s.en)}</option>)}
          </select>
          <button type="button" className="btn-icon h-10 w-10" onClick={() => setOrder((o) => (o === "asc" ? "desc" : "asc"))} title={effectiveOrder === "asc" ? l("تصاعدي", "Ascending") : l("تنازلي", "Descending")} aria-label={l("عكس الترتيب", "Reverse order")}>
            {effectiveOrder === "asc" ? <ArrowUpAZ size={16} /> : <ArrowDownAZ size={16} />}
          </button>
          <TableFilterToggle open={showFilters} onToggle={() => setShowFilters((v) => !v)} activeCount={activeFilterCount} onClear={clearFilters} />
        </div>
      </div>

      <BulkActionBar
        count={selectedIds.length}
        onClear={() => setSelected(new Set())}
        total={totalMatching}
        allMatching={allMatchingSelected}
        onSelectAll={selectAllMatching}
        selectingAll={selectingAll}
      >
        <Button size="sm" variant="secondary" onClick={() => bulk("publish")} loading={busy === "publish"} icon={<Send size={14} />}>{l("نشر المحدد", "Publish selected")}</Button>
        <Button size="sm" variant="secondary" onClick={() => bulk("unpublish")} loading={busy === "unpublish"} icon={<XCircle size={14} />}>{l("إلغاء نشر المحدد", "Unpublish selected")}</Button>
        <Button size="sm" variant="secondary" onClick={() => setBulkEditOpen(true)} loading={busy === "edit"} icon={<Edit3 size={14} />}>{l("تعديل البيانات والوسوم", "Edit metadata & tags")}</Button>
        <Button size="sm" variant="secondary" onClick={() => bulk("generate_lyrics")} loading={busy === "generate_lyrics"} icon={<Wand2 size={14} />}>{l("توليد كلمات المحدد", "Generate lyrics")}</Button>
        <Button size="sm" variant="secondary" onClick={() => bulk("retag")} loading={busy === "retag"} icon={<RefreshCw size={14} />}>{l("إعادة وسم المحدد", "Re-tag selected")}</Button>
        {selectedFailed > 0 && (
          <Button size="sm" variant="danger" onClick={() => bulk("delete_failed")} loading={busy === "delete_failed"} icon={<Trash2 size={14} />}>
            {allMatchingSelected && totalMatching > items.length
              ? l("حذف الفاشلة ضمن المحدد", "Delete failed among selected")
              : l(`حذف الفاشلة المحددة (${num(selectedFailed, locale)})`, `Delete selected failed (${selectedFailed})`)}
          </Button>
        )}
        {staff?.role === "ADMIN" && <Button size="sm" variant="danger" onClick={() => { setBulkDeleteConfirm(""); setBulkDeleteOpen(true); }} icon={<Trash2 size={14} />}>{l("حذف المحدد نهائياً", "Delete selected permanently")}</Button>}
      </BulkActionBar>

      {loading && !data ? <PageLoader /> : !items.length && activeFilterCount === 0 && !q ? (
        <EmptyState icon={<AudioLines size={28} />} title={l("لا توجد تسجيلات مطابقة", "No matching tracks")} description={l("جرّب حالة أخرى أو غيّر البحث أو عوامل تصفية الأعمدة.", "Try another status tab, change the search query or clear the column filters.")} />
      ) : (
        <div className="panel overflow-x-auto">
          <table className="table-base min-w-[1120px]">
            <thead>
              <tr>
                <th className="w-8">
                  <SelectAllCheckbox
                    checked={allChecked}
                    indeterminate={someChecked}
                    onChange={(checked) => setSelected(checked ? new Set(items.map((i) => i.id)) : new Set())}
                    label={l("تحديد الكل في الصفحة", "Select all on page")}
                  />
                </th>
                <SortableTh label={l("التسجيل", "Recording")} sortKey="title" sort={sort} order={effectiveOrder} onSort={sortByHeader} />
                <SortableTh label={l("الحالة / الإصدار", "Status / version")} sortKey="status" sort={sort} order={effectiveOrder} onSort={sortByHeader} />
                <SortableTh label={l("التصنيف والمؤدون", "Genre & performers")} sortKey="genre" sort={sort} order={effectiveOrder} onSort={sortByHeader} />
                <SortableTh label={l("المدة والاستماع", "Duration & plays")} sortKey="duration" sort={sort} order={effectiveOrder} onSort={sortByHeader} />
                <SortableTh label={l("آخر تحديث", "Updated")} sortKey="updated_at" sort={sort} order={effectiveOrder} onSort={sortByHeader} />
                <th className="text-end">{l("إجراءات", "Actions")}</th>
              </tr>
              <ColumnFilterRow cells={trackFilterCells} values={trackFilterValues} onChange={changeFilter} onClear={clearFilters} activeCount={activeFilterCount} visible={showFilters} />
            </thead>
            <tbody>
              {!items.length && <tr><td colSpan={7} className="py-6 text-center text-sm text-muted">{l("لا توجد تسجيلات مطابقة لعوامل التصفية.", "No tracks match the column filters.")}</td></tr>}
              {items.map((tr) => (
                <tr key={tr.id} className={cn("cursor-pointer hover:bg-surface2/40", tr.status === "FAILED" && "bg-danger/[0.03]")} onClick={() => openEdit(tr.id)}>
                  <td onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--c-brand))]" checked={selected.has(tr.id)} onChange={() => setSelected((prev) => { const n = new Set(prev); n.has(tr.id) ? n.delete(tr.id) : n.add(tr.id); return n; })} aria-label={l("تحديد", "Select")} />
                  </td>
                  <td>
                    <div className="flex items-center gap-2.5">
                      <Cover track={tr} className="h-11 w-11" rounded="rounded-xl" iconSize={11} />
                      <div className="min-w-0">
                        <div className="line-clamp-1 font-bold">{tr.title}</div>
                        <div className="mt-0.5 text-[11px] text-muted ltr">{tr.id}</div>
                        {tr.failure_reason && <div className="mt-0.5 line-clamp-1 text-[10px] text-danger ltr" dir="ltr">{tr.failure_reason}</div>}
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5"><StatusBadge status={tr.status} staff /><span className="rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-bold text-gold">v{num(tr.version, locale)}</span></div>
                    {tr.lyrics_status && <div className="mt-1 text-[10px] text-muted">{l("الكلمات", "Lyrics")}: {tr.lyrics_status === "APPROVED" ? l("معتمدة", "Approved") : l("مسودة", "Draft")}</div>}
                  </td>
                  <td>
                    <div className="text-xs font-semibold">{tr.genre ? tr.genre.name_ar : "—"}</div>
                    <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">{(tr.performers || []).map((p) => p.name_ar).join("، ") || l("بدون مؤدٍ", "No performer")}</div>
                  </td>
                  <td className="whitespace-nowrap text-xs"><span className="ltr">{formatDuration(tr.duration_sec, locale)}</span><div className="text-[10px] text-muted">{num(tr.play_count, locale)} {l("تشغيل", "plays")}</div></td>
                  <td className="whitespace-nowrap text-xs">{timeAgo(tr.updated_at, locale)}<div className="text-[10px] text-muted">{formatDateTime(tr.updated_at, locale)}</div></td>
                  <td className="text-end" onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {tr.status === "DRAFT" && <button type="button" className="btn-primary btn-sm !px-2.5 !py-1" onClick={() => rowAction(tr, "publish")} disabled={busy === `publish-${tr.id}`} title={l("نشر", "Publish")}>{l("نشر", "Publish")}</button>}
                      {tr.status === "READY" && <button type="button" className="btn-secondary btn-sm !px-2.5 !py-1" onClick={() => rowAction(tr, "unpublish")} disabled={busy === `unpublish-${tr.id}`} title={l("إلغاء النشر", "Unpublish")}>{l("إلغاء النشر", "Unpublish")}</button>}
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => openEdit(tr.id)} title={l("تعديل", "Edit")} aria-label={l("تعديل", "Edit")}><Edit3 size={14} /></button>
                      <Link to={to(`/staff/lyrics/${tr.id}`)} className="btn-icon h-8 w-8" onClick={(e) => e.stopPropagation()} title={l("محرر الكلمات", "Lyrics editor")} aria-label={l("محرر الكلمات", "Lyrics editor")}><Mic2 size={14} /></Link>
                      {(tr.status === "READY" || tr.status === "DRAFT") && tr.lyrics_status !== "APPROVED" && <button type="button" className="btn-icon h-8 w-8" onClick={() => rowAction(tr, "generate-lyrics")} disabled={busy === `generate-lyrics-${tr.id}`} title={l("توليد كلمات", "Generate lyrics")} aria-label={l("توليد كلمات", "Generate lyrics")}><Wand2 size={14} /></button>}
                      {tr.master_available && <button type="button" className="btn-icon h-8 w-8" onClick={() => rowAction(tr, "retag")} disabled={busy === `retag-${tr.id}`} title={l("إعادة وسم (دون زيادة الإصدار)", "Re-tag (no version bump)")} aria-label={l("إعادة وسم", "Re-tag")}><RefreshCw size={14} /></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button>
          <span className="text-xs text-muted">{l(`صفحة ${num(page, locale)} من ${num(data.pages, locale)}`, `Page ${page} of ${data.pages}`)}</span>
          <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button>
        </div>
      )}
      {editId && <StaffTrackEditModal key={editId} trackId={editId} onClose={closeEdit} onSaved={() => load(true)} />}
      {bulkEditOpen && selectedIds.length > 0 && <BulkTrackEditModal ids={selectedIds} onClose={() => setBulkEditOpen(false)} onDone={() => { setSelected(new Set()); load(); }} />}
      <Modal
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        title={l("تأكيد الحذف النهائي الجماعي", "Confirm permanent bulk deletion")}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulkDeleteOpen(false)} disabled={busy === "delete"}>{t("cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => bulk("delete", { confirm: true })}
              loading={busy === "delete"}
              disabled={bulkDeleteConfirm.trim() !== "DELETE"}
              icon={<Trash2 size={15} />}
            >
              {l(`حذف ${arCount(selectedIds.length, "recording")} نهائياً`, `Delete ${countPhrase(selectedIds.length, "en", "recording")} permanently`)}
            </Button>
          </>
        }
      >
        <p className="text-sm leading-7 text-muted">
          {l(
            `سيُحذف ${arCount(selectedIds.length, "recording")} نهائياً مع الملفات الرئيسية ونسخ البث والصوت المصغّر والأغلفة ونسخ التنزيل وكل الإشارات المكتبية. يبقى سجل الإثبات غير القابل للتعديل. اكتب DELETE للتأكيد.`,
            `This will permanently delete ${countPhrase(selectedIds.length, "en", "recording")} with masters, streaming renditions, waveforms, artwork, download copies and all library references. The immutable provenance registry remains. Type DELETE to confirm.`,
          )}
        </p>
        <input
          className="input mt-3 ltr"
          dir="ltr"
          value={bulkDeleteConfirm}
          onChange={(e) => setBulkDeleteConfirm(e.target.value)}
          placeholder="DELETE"
          autoFocus
        />
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Direct-add & batch-add
// ---------------------------------------------------------------------------
export function StaffAddPage() {
  const { t, l, locale, to } = useI18n();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState<"direct" | "batch">("direct");
  const [options, setOptions] = useState<any | null>(null);
  const [surahs, setSurahs] = useState<any[]>([]);
  const [config, setConfig] = useState<any | null>(null);
  // Direct form
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileDuration, setFileDuration] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [genreId, setGenreId] = useState("");
  const [performerNames, setPerformerNames] = useState<string[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [maqamat, setMaqamat] = useState<string[]>([]);
  const [lyricists, setLyricists] = useState("");
  const [recDate, setRecDate] = useState("");
  const [riwayaId, setRiwayaId] = useState("hafs");
  const [quranRefs, setQuranRefs] = useState<QuranRef[]>([]);
  const [hadithBook, setHadithBook] = useState("");
  const [hadithRefs, setHadithRefs] = useState<HadithRef[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [artFile, setArtFile] = useState<File | null>(null);
  const [remoteArt, setRemoteArt] = useState("");
  const [autoLyrics, setAutoLyrics] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<any | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const artRef = useRef<HTMLInputElement | null>(null);
  // Batch
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState(0);
  const [batchResult, setBatchResult] = useState<any | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const batchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    get("/api/options").then(setOptions).catch(() => undefined);
    get("/api/surahs").then((d) => setSurahs(d.surahs || [])).catch(() => undefined);
    get("/api/config").then(setConfig).catch(() => undefined);
  }, []);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const replaceFile = (f: File | null) => {
    setPreviewUrl(f ? URL.createObjectURL(f) : null);
    setFileDuration(null);
    setFile(f);
  };

  const root = genreRootOf(genreId, options?.genres || []);
  const isQuran = root === "recitations";
  const isHadith = root === "hadith";
  const isLyricist = root === "nasheeds" || root === "hidaa";
  const maqamatAll: any[] = options?.maqamat || [];
  const riwayat: any[] = options?.riwayat || [];
  const maxMb = Number(config?.upload_max_mb) || 500;
  const maxBatch = Number(config?.max_batch_files) || 50;
  const isAdmin = staff?.role === "ADMIN";

  const submitDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLastResult(null);
    if (!file) return setError(l("اختر ملفاً صوتياً.", "Choose an audio file."));
    if (!title.trim()) return setError(l("العنوان مطلوب.", "Title is required."));
    if (!genreId) return setError(l("اختر التصنيف.", "Choose a genre."));
    const payload: any = {
      title: title.trim(), genre_id: genreId, performer_names: performerNames, place_name: placeName.trim(), maqamat,
      lyricists: isLyricist ? lyricists.split(/[,،]/).map((s) => s.trim()).filter(Boolean) : [],
      custom_tags: tags, auto_lyrics: autoLyrics,
    };
    if (recDate.trim()) payload.recording_date = recDate.trim();
    if (remoteArt.trim()) payload.artwork_remote_url = remoteArt.trim();
    if (isQuran) { payload.riwaya_id = riwayaId; payload.quran_refs = quranRefs; }
    if (isHadith) { payload.hadith_book = hadithBook.trim(); payload.hadith_refs = hadithRefs; }
    const form = new FormData();
    form.append("audio", file);
    form.append("payload_json", JSON.stringify(payload));
    if (artFile) form.append("artwork", artFile);
    setBusy(true);
    setProgress(0);
    try {
      const d = await uploadWithProgress("/api/staff/direct-add", form, (p) => setProgress(p));
      setLastResult(d);
      toast(l(`أُضيف التسجيل «${d.track?.title}» بالإصدار 1 وجدولت معالجته. سيظهر منشوراً بعد نجاح المعالجة والتوقيع.`, `Track “${d.track?.title}” added at version 1 and queued for processing. It will publish once processing and signing succeed.`), "success");
      replaceFile(null); setTitle(""); setGenreId(""); setPerformerNames([]); setPlaceName(""); setMaqamat([]); setLyricists(""); setRecDate(""); setRiwayaId("hafs"); setQuranRefs([]); setHadithRefs([]); setHadithBook(""); setTags([]); setArtFile(null); setRemoteArt("");
      if (fileRef.current) fileRef.current.value = "";
      if (artRef.current) artRef.current.value = "";
    } catch (err) {
      setError(errText(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const addBatchFiles = (files: FileList | File[]) => {
    const arr = Array.from(files);
    const allowed = ["mp3", "m4a", "flac", "wav", "ogg", "aac", "mp4"];
    const accepted: File[] = [];
    for (const f of arr) {
      const ext = (f.name.split(".").pop() || "").toLowerCase();
      if (!allowed.includes(ext)) { toast(l(`تجاهلنا «${f.name}»: صيغة غير مدعومة.`, `Skipped “${f.name}”: unsupported format.`), "error"); continue; }
      if (f.size > maxMb * 1024 * 1024) { toast(l(`تجاهلنا «${f.name}»: الحجم يتجاوز ${num(maxMb, locale)} م.ب.`, `Skipped “${f.name}”: exceeds ${maxMb} MB.`), "error"); continue; }
      accepted.push(f);
    }
    setBatchFiles((prev) => {
      const existing = new Set(prev.map((f) => `${f.name}-${f.size}`));
      const merged = [...prev];
      for (const f of accepted) { if (!existing.has(`${f.name}-${f.size}`)) merged.push(f); }
      if (!isAdmin && merged.length > maxBatch) { toast(l(`الحد الأقصى ${countPhrase(maxBatch, "ar", "file")} في الدفعة الواحدة.`, `A batch accepts at most ${countPhrase(maxBatch, "en", "file")}.`), "info"); return merged.slice(0, maxBatch); }
      return merged;
    });
    setBatchResult(null);
  };

  const submitBatch = async () => {
    if (!batchFiles.length) return;
    setBatchBusy(true);
    setBatchProgress(0);
    setBatchResult(null);
    try {
      let d: any;
      if (isAdmin && batchFiles.length > 10) {
        // Admins are not capped by file count or time; chunk the transfer so
        // large batches stay within proxy/request limits while still finishing.
        const chunkSize = 10;
        const results: any[] = [];
        let accepted = 0;
        let rejected = 0;
        let done = 0;
        for (let i = 0; i < batchFiles.length; i += chunkSize) {
          const chunk = batchFiles.slice(i, i + chunkSize);
          const form = new FormData();
          for (const f of chunk) form.append("files", f);
          const part = await uploadWithProgress("/api/staff/batch-add", form, (p) => {
            setBatchProgress(Math.round(((done + (chunk.length * p) / 100) / batchFiles.length) * 100));
          });
          accepted += Number(part?.accepted || 0);
          rejected += Number(part?.rejected || 0);
          results.push(...(part?.results || []));
          done += chunk.length;
          setBatchProgress(Math.round((done / batchFiles.length) * 100));
        }
        d = { ok: true, total: batchFiles.length, accepted, rejected, lyrics_enabled: false, results };
      } else {
        const form = new FormData();
        for (const f of batchFiles) form.append("files", f);
        d = await uploadWithProgress("/api/staff/batch-add", form, (p) => setBatchProgress(p));
      }
      setBatchResult(d);
      toast(l(`اكتملت الدفعة: تم قبول ${num(d.accepted, locale)} ورفض ${num(d.rejected, locale)}. الكلمات معطّلة لهذه الدفعة.`, `Batch finished: ${d.accepted} accepted, ${d.rejected} rejected. Lyrics are disabled for this batch.`), d.accepted ? "success" : "info");
      if (d.accepted) setBatchFiles([]);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBatchBusy(false);
    }
  };

  const toggleMaqam = (m: string) => setMaqamat((p) => (p.includes(m) ? p.filter((x) => x !== m) : [...p, m]));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold">{l("الإضافة المباشرة والدفعية", "Direct-add & batch-add")}</h1>
        <p className="mt-1 max-w-3xl text-sm leading-7 text-muted">
          {isAdmin
            ? l("أضف تسجيلاً واحداً بنموذج بيانات كامل يُنشر بعد المعالجة بالإصدار 1، أو أضف أي عدد من الملفات المشبعة بوسوم تحبير المضمّنة دون حدّ للعدد أو الوقت (للمدير). تُنشأ المؤدون والأماكن غير الموجودة تلقائياً، والرواية الافتراضية حفص إن لم تُحدَّد، ومراجع السور وبيانات الحديث اختيارية. الكلمات معطّلة للدفعة.", "Add a single recording with a complete metadata form (published at version 1 after processing), or add any number of files carrying embedded Tahbeer tags with no file-count or time limit (admin). Missing performers and places are created automatically, riwaya defaults to Hafs when unspecified, and surah references and Hadith details are optional. Lyrics are disabled for batches.")
            : l("أضف تسجيلاً واحداً بنموذج بيانات كامل يُنشر بعد المعالجة بالإصدار 1، أو أضف حتى 50 ملفاً مشبعاً بوسوم تحبير المضمّنة. تُنشأ المؤدون والأماكن غير الموجودة تلقائياً، والرواية الافتراضية حفص إن لم تُحدَّد، ومراجع السور وبيانات الحديث اختيارية. الإضافة الدفعية تتطلب مطابقة تامة للتصنيفات وتُعطّل الكلمات تلقائياً.", "Add a single recording with a complete metadata form (published at version 1 after processing), or add up to 50 files carrying embedded Tahbeer tags. Missing performers and places are created automatically, riwaya defaults to Hafs when unspecified, and surah references and Hadith details are optional. Batch-add requires exact taxonomy matches and disables lyrics by default.")}
        </p>
      </div>
      <Tabs value={tab} onChange={(v) => setTab(v as any)} className="w-fit" tabs={[{ id: "direct", label: l("إضافة مباشرة (ملف واحد)", "Direct-add (one file)") }, { id: "batch", label: isAdmin ? l("إضافة دفعية (عدد غير محدود)", "Batch-add (unlimited files)") : l(`إضافة دفعية (حتى ${num(maxBatch, locale)} ملفاً)`, `Batch-add (up to ${maxBatch} files)`) }]} />

      {tab === "direct" && (
        <form onSubmit={submitDirect} className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          <div className="space-y-5">
            <section className="panel p-5">
              <h2 className="mb-3 font-display text-lg font-bold">{l("الملف الصوتي", "Audio file")}</h2>
              <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); replaceFile(e.dataTransfer.files?.[0] || null); }} className={cn("flex flex-col items-center justify-center gap-2.5 rounded-3xl border-2 border-dashed p-6 text-center transition", file ? "border-brand/50 bg-brand/[0.04]" : "border-line bg-bg/40 hover:border-gold/50")}>
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-brand/12 text-brand">{file ? <FileAudio size={24} /> : <UploadCloud size={24} />}</div>
                {file ? <><div className="font-bold">{file.name}</div><div className="text-xs text-muted">{formatBytes(file.size, locale)}</div></> : <><div className="text-sm font-bold">{l("اسحب ملفاً صوتياً هنا أو اختره", "Drop an audio file here or choose one")}</div><div className="text-xs text-muted">MP3 · M4A · FLAC · WAV · OGG · AAC · MP4 — ≤ {num(maxMb, locale)} MB</div></>}
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button type="button" className="btn-secondary btn-sm" onClick={() => fileRef.current?.click()}><UploadCloud size={14} /> {file ? l("استبدال", "Replace") : l("اختيار ملف", "Choose file")}</button>
                  {file && <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => { replaceFile(null); if (fileRef.current) fileRef.current.value = ""; }}><X size={14} /> {l("إزالة", "Remove")}</button>}
                </div>
                <input ref={fileRef} type="file" accept=".mp3,.m4a,.flac,.wav,.ogg,.aac,.mp4,audio/*,video/mp4" className="hidden" onChange={(e) => { replaceFile(e.target.files?.[0] || null); e.currentTarget.value = ""; }} />
              </div>
              {file && previewUrl && (
                <div className="mt-4 rounded-2xl border border-line bg-bg/50 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2 text-xs font-bold text-muted">
                    <span>{l("معاينة محلية قبل الإضافة", "Local preview before adding")}</span>
                    {fileDuration != null && <span dir="ltr">{formatDuration(fileDuration, locale)}</span>}
                  </div>
                  <audio
                    controls
                    src={previewUrl}
                    className="w-full"
                    onLoadedMetadata={(e) => {
                      const d = (e.currentTarget as HTMLAudioElement).duration;
                      if (Number.isFinite(d)) setFileDuration(d);
                    }}
                  />
                </div>
              )}
            </section>
            <section className="panel space-y-3.5 p-5">
              <h2 className="font-display text-lg font-bold">{l("بيانات التسجيل", "Recording metadata")}</h2>
              <Field label={l("العنوان (بالعربية)", "Title (Arabic)")} required><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={l("نوع التسجيل", "Recording type")} required>
                  <select className="input" value={genreId} onChange={(e) => setGenreId(e.target.value)}>
                    <option value="">{l("اختر التصنيف…", "Choose genre…")}</option>
                    {(options?.genres || []).map((g: any) => <option key={g.id} value={g.id}>{locale === "ar" ? g.name_ar : g.name_en || g.name_ar}</option>)}
                  </select>
                </Field>
                <Field group label={l("مكان التسجيل", "Recording place")}>
                  <PlaceInput value={placeName} onChange={setPlaceName} options={options?.places || []} />
                </Field>
              </div>
              <Field group label={l("المؤدون (بالترتيب)", "Performers (ordered)")}>
                <PerformersInput value={performerNames} onChange={setPerformerNames} options={options?.performers || []} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field group label={l("تاريخ التسجيل", "Recording date")}>
                  <RecordingDateInput value={recDate} onChange={setRecDate} locale={locale} />
                </Field>
                <Field label={l("المقامات", "Maqamat")}>
                  <div className="flex flex-wrap gap-1.5">{maqamatAll.map((m: any) => <button key={m.name_ar} type="button" onClick={() => toggleMaqam(m.name_ar)} className={cn("chip py-1.5 transition", maqamat.includes(m.name_ar) && "chip-active")}>{m.name_ar}</button>)}</div>
                </Field>
              </div>
              {isQuran && (
                <>
                  <Field label={l("الرواية (اختيارية — افتراضياً حفص)", "Riwaya (optional — defaults to Hafs)")}>
                    <select className="input" value={riwayaId} onChange={(e) => setRiwayaId(e.target.value)}>
                      <option value="hafs">{l("حفص عن عاصم", "Hafs")}</option>
                      {riwayat.filter((r: any) => r.id !== "hafs").map((r: any) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                    </select>
                  </Field>
                  <Field label={l("مجموعات السور والآيات (اختيارية)", "Surah/ayah sets (optional)")}>
                    <QuranRefsEditor value={quranRefs} onChange={setQuranRefs} surahs={surahs} allowEmpty />
                  </Field>
                </>
              )}
              {isHadith && (
                <>
                  <Field label={l("كتاب الحديث (اختياري)", "Hadith book (optional)")}><input className="input" value={hadithBook} onChange={(e) => setHadithBook(e.target.value)} maxLength={200} /></Field>
                  <Field label={l("الفصول والأرقام (اختيارية)", "Chapters and numbers (optional)")}><HadithRefsEditor value={hadithRefs} onChange={setHadithRefs} allowEmpty /></Field>
                </>
              )}
              {isLyricist && <Field label={l("كاتب الكلمات", "Lyricist")}><input className="input" value={lyricists} onChange={(e) => setLyricists(e.target.value)} /></Field>}
              <Field group label={l("وسوم مخصصة (غير مضمّنة)", "Custom tags (never embedded)")}>
                <TagsInput value={tags} onChange={setTags} />
              </Field>
            </section>
          </div>
          <aside className="space-y-5">
            <section className="panel p-5">
              <h2 className="mb-3 font-display text-lg font-bold">{l("الغلاف (اختياري)", "Artwork (optional)")}</h2>
              <div className="flex items-center gap-4">
                <div className="grid h-24 w-24 shrink-0 place-items-center overflow-hidden rounded-2xl border border-line bg-surface2 text-gold">{artFile ? <img src={URL.createObjectURL(artFile)} alt="" className="h-full w-full object-cover" /> : <ImagePlus size={24} />}</div>
                <div className="min-w-0 flex-1 space-y-2">
                  <button type="button" className="btn-secondary btn-sm w-full" onClick={() => artRef.current?.click()}><ImagePlus size={14} /> {artFile ? l("استبدال الصورة", "Replace image") : l("اختيار صورة JPEG/PNG", "Choose JPEG/PNG")}</button>
                  {artFile && <button type="button" className="btn-ghost btn-sm w-full text-danger" onClick={() => { setArtFile(null); if (artRef.current) artRef.current.value = ""; }}>{l("إزالة", "Remove")}</button>}
                  <input ref={artRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => setArtFile(e.target.files?.[0] || null)} />
                  <input className="input ltr text-xs" dir="ltr" value={remoteArt} onChange={(e) => setRemoteArt(e.target.value)} placeholder={l("أو رابط HTTPS للغلاف…", "Or HTTPS artwork URL…")} />
                </div>
              </div>
            </section>
            <section className="panel p-5">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-line bg-bg/35 p-3 text-xs leading-6"><input type="checkbox" className="mt-1 h-4 w-4 accent-[rgb(var(--c-brand))]" checked={autoLyrics} onChange={(e) => setAutoLyrics(e.target.checked)} /><span>{l("توليد مسودة كلمات متزامنة تلقائياً بعد نجاح المعالجة.", "Generate a synchronized lyrics draft after processing succeeds.")}</span></label>
              {error && <p className="mt-3 flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertTriangle size={15} className="mt-1 shrink-0" /> {error}</p>}
              {busy && <div className="mt-3"><div className="mb-1 flex justify-between text-xs font-semibold"><span>{l("جارٍ الرفع…", "Uploading…")}</span><span>{num(progress, locale)}%</span></div><div className="h-2 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-gold transition-[width]" style={{ width: `${progress}%` }} /></div></div>}
              <Button type="submit" className="mt-3 h-12 w-full" loading={busy} icon={<UploadCloud size={17} />}>{l("إضافة مباشرة ونشر بالإصدار 1", "Direct-add & publish at v1")}</Button>
              <p className="mt-2 text-center text-[11px] leading-5 text-muted">{l("ينشئ التسجيل فوراً بالإصدار 1 في حالة «قيد المعالجة»، ثم يُنشر تلقائياً عند نجاح المعالجة والتوقيع.", "Creates the track immediately at version 1 in PROCESSING, then publishes automatically when processing and signing succeed.")}</p>
            </section>
            {lastResult && (
              <section className="panel border-success/40 bg-success/[0.05] p-4 text-sm leading-7">
                <div className="flex items-center gap-2 font-bold text-success"><CheckCircle2 size={17} /> {l("أُضيف التسجيل بالإصدار 1", "Track added at version 1")}</div>
                <div className="mt-1 text-xs text-muted">{lastResult.track?.title} • <span className="ltr">{lastResult.track_id}</span></div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary btn-sm" onClick={() => nav(to(`/staff/tracks?edit=${lastResult.track_id}`))}>{l("فتح في إدارة التسجيلات", "Open in Track management")}</button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setLastResult(null)}>{l("إخفاء", "Dismiss")}</button>
                </div>
              </section>
            )}
          </aside>
        </form>
      )}

      {tab === "batch" && (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <section className="panel p-5">
            <h2 className="mb-2 font-display text-lg font-bold">{l("ملفات الدفعة", "Batch files")}</h2>
            <p className="mb-3 text-xs leading-6 text-muted">{l("تُقرأ البيانات المضمّنة من وسوم الملفات نفسها (العنوان، المؤدون، المكان، المقامات، التصنيف، التاريخ، الرواية/الكتاب، العنوان الفرعي/الفصول). يجب أن يطابق التصنيف والمقامات القيم المعتمدة، بينما تُنشأ المؤدون والأماكن غير الموجودة تلقائياً. الرواية اختيارية وافتراضياً حفص، ومراجع السور والآيات وبيانات الحديث (الكتاب والفصول) اختيارية. الكلمات معطّلة لهذه الدفعة.", "Embedded metadata fields are read from each file’s own tags (title, performers, place, maqamat, genre, date, riwaya/book, subtitle/chapters). Genre and maqamat must match approved values exactly, while missing performers and places are created automatically. Riwaya is optional and defaults to Hafs, surah/ayah references are optional, and Hadith details (book and chapters) are optional. Lyrics are disabled for the batch.")}</p>
            <div onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(e) => { e.preventDefault(); setDragOver(false); addBatchFiles(e.dataTransfer.files); }} className={cn("flex flex-col items-center justify-center gap-2.5 rounded-3xl border-2 border-dashed p-7 text-center transition", dragOver ? "border-gold bg-gold/[0.06]" : "border-line bg-bg/40 hover:border-gold/50")}>
              <div className="grid h-14 w-14 place-items-center rounded-2xl bg-gold/15 text-gold"><UploadCloud size={26} /></div>
              <div className="font-bold">{l("اسحب عدة ملفات صوتية هنا أو اخترها", "Drop multiple audio files here or choose them")}</div>
              <div className="text-xs text-muted">
                {isAdmin
                  ? l(`عدد غير محدود من الملفات • كل ملف حتى ${num(maxMb, locale)} م.ب • لا تُفعَّل الكلمات`, `Unlimited files per batch • ${maxMb} MB per file • lyrics disabled`)
                  : l(`حتى ${countPhrase(maxBatch, "ar", "file")} في الدفعة • كل ملف حتى ${num(maxMb, locale)} م.ب • لا تُفعَّل الكلمات`, `Up to ${countPhrase(maxBatch, "en", "file")} per batch • ${maxMb} MB per file • lyrics disabled`)}
              </div>
              <button type="button" className="btn-secondary btn-sm" onClick={() => batchRef.current?.click()}><Plus size={14} /> {l("اختيار ملفات", "Choose files")}</button>
              <input ref={batchRef} type="file" multiple accept=".mp3,.m4a,.flac,.wav,.ogg,.aac,.mp4,audio/*,video/mp4" className="hidden" onChange={(e) => { if (e.target.files) addBatchFiles(e.target.files); e.currentTarget.value = ""; }} />
            </div>
            {batchFiles.length > 0 && (
              <>
                <ul className="mt-4 max-h-72 space-y-1.5 overflow-y-auto pe-1">
                  {batchFiles.map((f, i) => (
                    <li key={`${f.name}-${f.size}-${i}`} className="flex items-center gap-2.5 rounded-2xl border border-line/70 bg-bg/35 px-3 py-2 text-xs">
                      <FileAudio size={15} className="shrink-0 text-gold" />
                      <span className="min-w-0 flex-1 truncate font-semibold">{f.name}</span>
                      <span className="shrink-0 text-muted">{formatBytes(f.size, locale)}</span>
                      <button type="button" onClick={() => setBatchFiles((prev) => prev.filter((_, idx) => idx !== i))} className="rounded-full p-1 text-muted hover:bg-danger/10 hover:text-danger" aria-label={l("إزالة", "Remove")}><X size={13} /></button>
                    </li>
                  ))}
                </ul>
                {batchBusy && <div className="mt-3"><div className="mb-1 flex justify-between text-xs font-semibold"><span>{l("جارٍ رفع الدفعة…", "Uploading batch…")}</span><span>{num(batchProgress, locale)}%</span></div><div className="h-2 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-gold transition-[width]" style={{ width: `${batchProgress}%` }} /></div></div>}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted">{l(`${arCount(batchFiles.length, "file")} جاهزة للإرسال`, `${countPhrase(batchFiles.length, "en", "file")} ready`)}</span>
                  <div className="flex gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setBatchFiles([])} disabled={batchBusy}>{l("تفريغ القائمة", "Clear list")}</Button>
                    <Button onClick={submitBatch} loading={batchBusy} icon={<UploadCloud size={16} />}>{l("بدء الإضافة الدفعية", "Start batch-add")}</Button>
                  </div>
                </div>
              </>
            )}
          </section>
          <section className="panel p-5">
            <h2 className="mb-3 font-display text-lg font-bold">{l("نتائج الدفعة (لكل ملف)", "Batch results (per file)")}</h2>
            {!batchResult ? (
              <p className="rounded-2xl bg-surface2/60 p-4 text-xs leading-7 text-muted">{l("ستظهر هنا نتيجة كل ملف: مقبول مع معرّف التسجيل والإصدار 1، أو مرفوض مع سبب واضح (وسم مفقود، تصنيف غير مطابق، عنوان سور غير قابل للتحليل، مرجع حديث غير موجود، …).", "Per-file results appear here: accepted with track ID and version 1, or rejected with a clear reason (missing tag, taxonomy mismatch, unparseable Quran subtitle, missing Hadith reference, …).")}</p>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap gap-2">
                  <Badge tone="success">{l("مقبول", "Accepted")}: {num(batchResult.accepted, locale)}</Badge>
                  <Badge tone="danger">{l("مرفوض", "Rejected")}: {num(batchResult.rejected, locale)}</Badge>
                  <Badge tone="muted">{l("الكلمات معطّلة", "Lyrics disabled")}</Badge>
                </div>
                <ul className="max-h-[480px] space-y-2 overflow-y-auto pe-1">
                  {(batchResult.results || []).map((r: any, i: number) => (
                    <li key={i} className={cn("rounded-2xl border p-3 text-xs", r.ok ? "border-success/30 bg-success/[0.05]" : "border-danger/30 bg-danger/[0.04]")}>
                      <div className="flex items-center gap-2">
                        {r.ok ? <CheckCircle2 size={15} className="shrink-0 text-success" /> : <XCircle size={15} className="shrink-0 text-danger" />}
                        <span className="min-w-0 flex-1 truncate font-bold">{r.filename}</span>
                        {r.ok && <span className="shrink-0 rounded-full bg-brand/12 px-2 py-0.5 font-mono text-[10px] text-brand">v{r.version} • {r.track_id}</span>}
                      </div>
                      {r.ok ? <div className="mt-1 text-muted">{l("أُضيف:", "Added:")} {r.title} — <Link to={`/${locale}/staff/tracks?edit=${r.track_id}`} className="link">{l("فتح", "Open")}</Link></div> : <div className="mt-1 leading-6 text-danger">{r.error}</div>}
                    </li>
                  ))}
                </ul>
                <button type="button" className="btn-secondary btn-sm mt-3" onClick={() => nav(to("/staff/tracks?status=PROCESSING"))}>{l("متابعة المعالجة في إدارة التسجيلات", "Follow processing in Track management")}</button>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
