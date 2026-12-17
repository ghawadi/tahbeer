import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Download,
  Edit3,
  FileWarning,
  Heart,
  Info,
  ListMusic,
  MapPin,
  Mic2,
  Music2,
  Pause,
  PencilLine,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  UserRound,
  XCircle,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useStaffAuth, useToast } from "../context/AppContexts";
import { usePlayer } from "../context/PlayerContext";
import { errText, get, post, put, uploadWithProgress, type Track } from "../lib/api";
import { compactNum, formatBytes, formatDateTime, formatDualDate, formatDuration, num, timeAgo } from "../lib/format";
import { Badge, Button, Cover, EmptyState, Field, InfoRow, Modal, PageLoader, Spinner, StatusBadge, Waveform, cn } from "../components/ui";
import { AddToPlaylistModal, DownloadButton, FavoriteButton, RateButton, ShareButton, Stars, performerLine, useLivePlayCount } from "../components/tracks";
import { LyricsPanel } from "../components/Player";

const PRECISION_LABEL: Record<string, [string, string]> = {
  year: ["السنة فقط", "Year only"],
  month: ["الشهر والسنة", "Month and year"],
  day: ["اليوم الكامل", "Full date"],
  "": ["غير محدد", "Unspecified"],
};

function FieldToggle({ checked, onChange, label, children }: { checked: boolean; onChange: (v: boolean) => void; label: string; children: React.ReactNode }) {
  return (
    <div className={cn("rounded-2xl border p-3.5 transition", checked ? "border-brand/50 bg-brand/[0.04]" : "border-line bg-surface/60")}>
      <label className="flex cursor-pointer items-center gap-2.5 text-sm font-bold">
        <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--c-brand))]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        {label}
      </label>
      {checked && <div className="mt-3">{children}</div>}
    </div>
  );
}

function CorrectionModal({ open, onClose, track }: { open: boolean; onClose: () => void; track: Track }) {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [options, setOptions] = useState<any>(null);
  const [fields, setFields] = useState<Record<string, boolean>>({});
  const [title, setTitle] = useState(track.title);
  const [genreId, setGenreId] = useState(track.genre?.id || "");
  const [performerIds, setPerformerIds] = useState<string[]>((track.performers || []).map((p) => p.id));
  const [placeId, setPlaceId] = useState(track.place?.id || "");
  const [maqamat, setMaqamat] = useState<string[]>(track.maqamat || []);
  const [lyricists, setLyricists] = useState((track.lyricists || []).join("، "));
  const [recordingDate, setRecordingDate] = useState(track.recording?.date || "");
  const [riwayaId, setRiwayaId] = useState(track.riwaya?.id || "");
  const [quranRefs, setQuranRefs] = useState(JSON.stringify(track.quran_refs || [], null, 1));
  const [hadithBook, setHadithBook] = useState(track.hadith_book || "");
  const [hadithRefs, setHadithRefs] = useState(JSON.stringify(track.hadith_refs || [], null, 1));
  const [tags, setTags] = useState((track.tags || []).join("، "));
  const [rationale, setRationale] = useState("");
  const [evidenceText, setEvidenceText] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const root = track.audio_type?.id;
  const isQuran = root === "recitations";
  const isHadith = root === "hadith";
  const isLyricistType = root === "nasheeds" || root === "hidaa";

  useEffect(() => {
    if (!open) return;
    setFields({});
    setRationale("");
    setEvidenceText("");
    setFile(null);
    setJsonError(null);
    setTitle(track.title);
    setGenreId(track.genre?.id || "");
    setPerformerIds((track.performers || []).map((p) => p.id));
    setPlaceId(track.place?.id || "");
    setMaqamat(track.maqamat || []);
    setLyricists((track.lyricists || []).join("، "));
    setRecordingDate(track.recording?.date || "");
    setRiwayaId(track.riwaya?.id || "");
    setQuranRefs(JSON.stringify(track.quran_refs || [], null, 1));
    setHadithBook(track.hadith_book || "");
    setHadithRefs(JSON.stringify(track.hadith_refs || [], null, 1));
    setTags((track.tags || []).join("، "));
    get("/api/options").then(setOptions).catch(() => undefined);
  }, [open, track]);

  const toggle = (k: string) => (v: boolean) => setFields((f) => ({ ...f, [k]: v }));
  const togglePerformer = (id: string) => setPerformerIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleMaqam = (m: string) => setMaqamat((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));

  const submit = async () => {
    setJsonError(null);
    const proposed: Record<string, any> = {};
    if (fields.title) proposed.title = title.trim();
    if (fields.genre) proposed.genre_id = genreId;
    if (fields.performers) proposed.performer_ids = performerIds;
    if (fields.place) proposed.place_id = placeId || null;
    if (fields.maqamat) proposed.maqamat = maqamat;
    if (fields.lyricists) proposed.lyricists = lyricists.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    if (fields.recording_date) proposed.recording_date = recordingDate.trim();
    if (fields.riwaya) proposed.riwaya_id = riwayaId;
    if (fields.quran_refs) {
      try {
        proposed.quran_refs = JSON.parse(quranRefs);
      } catch {
        setJsonError(l("صيغة مراجع السور والآيات يجب أن تكون JSON صالحاً.", "Surah/ayah sets must be valid JSON."));
        return;
      }
    }
    if (fields.hadith_book) proposed.hadith_book = hadithBook.trim();
    if (fields.hadith_refs) {
      try {
        proposed.hadith_refs = JSON.parse(hadithRefs);
      } catch {
        setJsonError(l("صيغة فصول وأرقام الأحاديث يجب أن تكون JSON صالحاً.", "Hadith chapter/number sets must be valid JSON."));
        return;
      }
    }
    if (fields.tags) proposed.custom_tags = tags.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    if (!Object.keys(proposed).length) {
      toast(l("اختر حقلاً واحداً على الأقل واقترح تعديله.", "Select at least one field to propose a correction."), "info");
      return;
    }
    if (rationale.trim().length < 10) {
      toast(l("اشرح سبب التصحيح في ١٠ أحرف على الأقل.", "Please explain the correction in at least 10 characters."), "info");
      return;
    }
    const form = new FormData();
    form.append("track_id", track.id);
    form.append("proposed", JSON.stringify(proposed));
    form.append("rationale", rationale.trim());
    form.append("evidence_text", evidenceText.trim());
    form.append("contact_email", contactEmail.trim());
    form.append("contact_phone", contactPhone.trim());
    if (file) form.append("evidence", file);
    setBusy(true);
    try {
      const d = await uploadWithProgress<{ id: string; access_token?: string }>("/api/corrections", form);
      if (d.access_token) {
        try {
          const raw = localStorage.getItem("tb-my-corrections");
          const list = raw ? JSON.parse(raw) : [];
          list.unshift({ id: d.id, token: d.access_token });
          localStorage.setItem("tb-my-corrections", JSON.stringify(list.slice(0, 30)));
        } catch {
          /* ignore */
        }
      }
      window.dispatchEvent(new CustomEvent("tb-library-changed"));
      toast(l("أُرسل طلب التصحيح إلى فريق المراجعة. يمكنك متابعة حالته من صفحة التصحيحات.", "Your correction request was sent to the review team. Track its status on the corrections page."), "success");
      onClose();
      nav(to("/corrections"));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(false);
    }
  };

  const genres = options?.genres || [];
  const performers = options?.performers || [];
  const places = options?.places || [];
  const riwayat = options?.riwayat || [];
  const maqList: { name_ar: string }[] = options?.maqamat || [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={l("طلب تصحيح البيانات الوصفية", "Request a metadata correction")}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
          <Button onClick={submit} loading={busy} icon={<Send size={16} />}>{l("إرسال طلب التصحيح", "Submit correction request")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-2xl border border-gold/30 bg-gold/[0.07] p-3.5 text-xs leading-6 text-ink/80">
          <Info size={16} className="mt-1 shrink-0 text-gold" />
          <span>{l("حدّد الحقول التي تقترح تصحيحها فقط. يراجع فريق تهبير كل طلب بشرياً، وعند الاعتماد تُحدَّث البيانات وتُعاد كتابتها في الملف الرئيسي ويُعاد توقيعه مع زيادة الإصدار.", "Tick only the fields you propose to correct. Tahbeer’s team reviews every request by hand; if approved, the metadata is updated, re-embedded in the master, re-signed and the version increments.")}</span>
        </div>
        <FieldToggle checked={!!fields.title} onChange={toggle("title")} label={l("العنوان", "Title")}>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
        </FieldToggle>
        <FieldToggle checked={!!fields.genre} onChange={toggle("genre")} label={l("نوع الصوت / التصنيف", "Audio type / genre")}>
          <select className="input" value={genreId} onChange={(e) => setGenreId(e.target.value)}>
            {genres.map((g: any) => (
              <option key={g.id} value={g.id}>{g.path_ar || g.name_ar}</option>
            ))}
          </select>
        </FieldToggle>
        <FieldToggle checked={!!fields.performers} onChange={toggle("performers")} label={l("المؤدون", "Performers")}>
          <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
            {performers.map((p: any) => {
              const active = performerIds.includes(p.id);
              return (
                <button key={p.id} type="button" onClick={() => togglePerformer(p.id)} className={cn("chip py-1.5", active && "chip-active")}>
                  {p.name_ar}
                </button>
              );
            })}
          </div>
        </FieldToggle>
        <FieldToggle checked={!!fields.place} onChange={toggle("place")} label={l("مكان التسجيل", "Recording place")}>
          <select className="input" value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
            <option value="">{l("غير معروف / بدون مكان", "Unknown / no place")}</option>
            {places.map((p: any) => (
              <option key={p.id} value={p.id}>{p.display_ar}</option>
            ))}
          </select>
        </FieldToggle>
        <FieldToggle checked={!!fields.maqamat} onChange={toggle("maqamat")} label={l("المقامات", "Maqamat")}>
          <div className="flex flex-wrap gap-1.5">
            {maqList.map((m) => {
              const active = maqamat.includes(m.name_ar);
              return (
                <button key={m.name_ar} type="button" onClick={() => toggleMaqam(m.name_ar)} className={cn("chip py-1.5", active && "chip-active")}>
                  {m.name_ar}
                </button>
              );
            })}
          </div>
        </FieldToggle>
        {isLyricistType && (
          <FieldToggle checked={!!fields.lyricists} onChange={toggle("lyricists")} label={l("كاتب الكلمات", "Lyricist")}>
            <input className="input" value={lyricists} onChange={(e) => setLyricists(e.target.value)} placeholder={l("أسماء مفصولة بفاصلة", "Names separated by commas")} />
          </FieldToggle>
        )}
        <FieldToggle checked={!!fields.recording_date} onChange={toggle("recording_date")} label={l("تاريخ التسجيل", "Recording date")}>
          <input className="input" dir="ltr" value={recordingDate} onChange={(e) => setRecordingDate(e.target.value.trim())} placeholder="YYYY أو YYYY-MM أو YYYY-MM-DD" />
        </FieldToggle>
        {isQuran && (
          <>
            <FieldToggle checked={!!fields.riwaya} onChange={toggle("riwaya")} label={l("الرواية", "Riwaya")}>
              <select className="input" value={riwayaId} onChange={(e) => setRiwayaId(e.target.value)}>
                {riwayat.map((r: any) => (
                  <option key={r.id} value={r.id}>{r.name_ar}</option>
                ))}
              </select>
            </FieldToggle>
            <FieldToggle checked={!!fields.quran_refs} onChange={toggle("quran_refs")} label={l("مجموعات السور والآيات (JSON)", "Quran surah/ayah sets (JSON)")}>
              <textarea className="input min-h-[110px] font-mono text-xs ltr" dir="ltr" value={quranRefs} onChange={(e) => setQuranRefs(e.target.value)} />
              <p className="mt-1.5 text-[11px] leading-5 text-muted">{l('مثال: [{"surah":1,"ayahs":[1,2,3,4,5,6,7]}]', 'Example: [{"surah":1,"ayahs":[1,2,3,4,5,6,7]}]')}</p>
            </FieldToggle>
          </>
        )}
        {isHadith && (
          <>
            <FieldToggle checked={!!fields.hadith_book} onChange={toggle("hadith_book")} label={l("كتاب الحديث", "Hadith book")}>
              <input className="input" value={hadithBook} onChange={(e) => setHadithBook(e.target.value)} />
            </FieldToggle>
            <FieldToggle checked={!!fields.hadith_refs} onChange={toggle("hadith_refs")} label={l("الفصول والأرقام (JSON)", "Chapters and numbers (JSON)")}>
              <textarea className="input min-h-[100px] font-mono text-xs ltr" dir="ltr" value={hadithRefs} onChange={(e) => setHadithRefs(e.target.value)} />
              <p className="mt-1.5 text-[11px] leading-5 text-muted">{l('مثال: [{"chapter":"باب النصيحة","numbers":[2]}]', 'Example: [{"chapter":"باب النصيحة","numbers":[2]}]')}</p>
            </FieldToggle>
          </>
        )}
        <FieldToggle checked={!!fields.tags} onChange={toggle("tags")} label={l("الوسوم المخصصة (بيانات منصة)", "Custom tags (platform data)")}>
          <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder={l("مفصولة بفاصلة", "Comma-separated")} />
        </FieldToggle>
        {jsonError && <p className="rounded-xl bg-danger/10 px-3 py-2 text-xs font-semibold text-danger">{jsonError}</p>}
        <Field label={l("سبب التصحيح والمصدر", "Rationale and source")} required>
          <textarea className="input min-h-[90px]" value={rationale} onChange={(e) => setRationale(e.target.value)} maxLength={3000} placeholder={l("اشرح لماذا تقترح هذا التصحيح وما مصدرك…", "Explain why this correction is needed and your source…")} />
        </Field>
        <Field label={l("نص الأدلة (اختياري)", "Evidence text (optional)")}>
          <textarea className="input min-h-[70px]" value={evidenceText} onChange={(e) => setEvidenceText(e.target.value)} maxLength={3000} />
        </Field>
        <Field label={l("ملف دليل (اختياري: صورة أو PDF أو نص حتى ٨ م.ب)", "Evidence file (optional: image, PDF or text up to 8 MB)")} hint={l("يراه فقط مقدّم الطلب والفريق المختص.", "Visible only to the submitter and authorised staff.")}>
          <input type="file" className="input py-2 text-xs" accept="image/jpeg,image/png,image/webp,application/pdf,text/plain" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </Field>
        {!user && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={l("بريدك للتواصل (اختياري)", "Contact email (optional)")}>
              <input type="email" className="input ltr" dir="ltr" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="name@example.com" />
            </Field>
            <Field label={l("جوالك للتواصل (اختياري)", "Contact phone (optional)")}>
              <input type="tel" className="input ltr" dir="ltr" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="+9665…" />
            </Field>
          </div>
        )}
        {user && <p className="text-xs text-muted">{l("سنراسلك عبر إشعاراتك عند مراجعة الطلب.", "We will notify you in-app when your request is reviewed.")}</p>}
      </div>
    </Modal>
  );
}

function PrivateNotePanel({ track, onRefresh }: { track: Track; onRefresh: () => Promise<void> | void }) {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [rating, setRating] = useState<number | null>(track.viewer?.rating ?? null);
  const [note, setNote] = useState(track.viewer?.comment || "");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setRating(track.viewer?.rating ?? null);
    setNote(track.viewer?.comment || "");
  }, [track.id, track.viewer?.rating, track.viewer?.comment]);
  const dirty = rating !== (track.viewer?.rating ?? null) || note !== (track.viewer?.comment || "");
  if (!user) {
    return (
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-gold/15 text-gold"><Star size={19} /></div>
          <div>
            <h3 className="font-display text-lg font-bold">{l("تقييمك وملاحظتك الخاصة", "Your private rating and note")}</h3>
            <p className="mt-1 max-w-xl text-xs leading-6 text-muted">{l("سجّل الدخول لتقييم التسجيل من ١ إلى ٥ نجوم وكتابة ملاحظة خاصة واحدة. لا يراها أحد غيرك ولا تُفهرس، وتُضاف فقط إلى نسخة تنزيلك.", "Sign in to rate this recording from 1–5 stars and keep one private note. Only you can see it, it is never indexed, and it is embedded only in your own download copy.")}</p>
          </div>
        </div>
        <Button onClick={() => nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`)}>{t("login")}</Button>
      </div>
    );
  }
  const save = async () => {
    setSaving(true);
    try {
      await put(`/api/tracks/${track.id}/rating`, { rating });
      await put(`/api/tracks/${track.id}/comment`, { body: note.trim() || null });
      toast(l("حُفظ تقييمك وملاحظتك بشكل خاص. أُبطلت نسخ التنزيل المخزنة لتُعاد ببياناتك الجديدة عند الطلب.", "Your private rating and note were saved. Cached download copies were invalidated so they regenerate with your latest private data."), "success");
      await onRefresh();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-gold/15 text-gold"><Star size={19} /></div>
          <div>
            <h3 className="font-display text-xl font-bold">{l("تقييمك وملاحظتك الخاصة", "Your private rating and note")}</h3>
            <p className="mt-1 max-w-2xl text-xs leading-6 text-muted">{l("خاصان بك وحدك: لا يظهران للآخرين ولا يُفهرسان ولا يُكتبان في الملف الرئيسي. يُضمَّنان فقط في نسخة التنزيل الخاصة بك عند تنزيل التسجيل.", "Private to you: never shown to others, never indexed, never written to the master. They are embedded only in your own download copy.")}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {track.viewer?.playlist_ids?.length ? <Badge tone="muted"><ListMusic size={11} /> {l(`في ${num(track.viewer.playlist_ids.length, locale)} قائمة`, `In ${track.viewer.playlist_ids.length} playlist(s)`)}</Badge> : null}
        </div>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-[auto_1fr] md:items-start">
        <div className="flex flex-col items-center gap-1.5 rounded-2xl bg-surface2/60 px-4 py-3">
          <Stars value={rating} onChange={setRating} size={30} />
          <button type="button" className="text-[11px] text-muted underline-offset-4 hover:underline" onClick={() => setRating(null)}>{rating ? l("مسح التقييم", "Clear rating") : l("بدون تقييم", "No rating")}</button>
        </div>
        <div>
          <textarea className="input min-h-[96px] resize-y" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={l("ملاحظة خاصة واحدة لهذا التسجيل (حتى ٤٠٠٠ حرف)…", "One private note for this recording (up to 4,000 characters)…")} />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">{num(note.length, locale)} / {num(4000, locale)}</span>
            <Button size="sm" onClick={save} loading={saving} disabled={!dirty}>{t("save")}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function TrackPage() {
  const { idOrSlug } = useParams();
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const player = usePlayer();
  const [track, setTrack] = useState<Track | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [staffBusy, setStaffBusy] = useState<string | null>(null);

  const load = useCallback(async (showLoader = false) => {
    if (!idOrSlug) return;
    if (showLoader) setLoading(true);
    try {
      const d = await get(`/api/tracks/${encodeURIComponent(idOrSlug)}`);
      setTrack(d.track);
      setNotFound(false);
      setError(null);
    } catch (e: any) {
      if (e?.status === 404) setNotFound(true);
      else setError(errText(e, locale));
    } finally {
      setLoading(false);
    }
  }, [idOrSlug, locale]);

  useEffect(() => {
    setTrack(null);
    setNotFound(false);
    load(true);
  }, [load]);

  useEffect(() => {
    if (track) document.title = `${track.title} — ${l("تهبير", "Tahbeer")}`;
    return () => {
      document.title = "تهبير · Tahbeer — مكتبة الصوت الإسلامي المنسّق";
    };
  }, [track, l]);

  // Refresh staff view when staff session changes.
  useEffect(() => {
    load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staff?.id]);

  const plays = useLivePlayCount(track?.id || "", track?.play_count || 0);
  const isCurrent = !!track && player.current?.id === track.id;
  const dur = track ? (isCurrent && player.duration > 0 ? player.duration : Number(track.duration_sec) || 0) : 0;
  const progress = isCurrent && dur > 0 ? Math.min(1, player.currentTime / dur) : 0;
  const date = useMemo(() => formatDualDate(track?.recording, locale), [track?.recording, locale]);

  const staffAction = async (action: "publish" | "unpublish" | "generate-lyrics" | "retag") => {
    if (!track) return;
    setStaffBusy(action);
    try {
      const d = await post(`/api/staff/tracks/${track.id}/${action}`, {});
      toast(action === "publish" ? l("نُشر التسجيل وأصبح متاحاً للجميع.", "The recording is now published.") : action === "unpublish" ? l("أُلغي نشر التسجيل؛ أصبح مرئياً للفريق فقط.", "The recording was unpublished and is now staff-only.") : action === "retag" ? l("أُعيد وسم الملف الرئيسي وتحديث التوقيع دون زيادة الإصدار.", "Master re-tagged and signature refreshed without a version increment.") : l("أُضيف توليد الكلمات إلى قائمة المهام.", "Lyrics generation was queued."), "success");
      if (d.track) setTrack(d.track);
      else await load(false);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setStaffBusy(null);
    }
  };

  if (loading && !track) return <PageLoader />;
  if (notFound || (!track && !error)) {
    return (
      <div className="container-page py-16">
        <EmptyState
          icon={<FileWarning size={28} />}
          title={l("التسجيل غير موجود", "Recording not found")}
          description={l("قد يكون الرابط غير صحيح، أو أن التسجيل مسودة غير منشورة لا يراها إلا فريق المراجعة.", "The link may be incorrect, or the recording may be an unpublished draft visible only to review staff.")}
          action={<Link to={to("/browse")} className="btn-primary">{l("العودة إلى المكتبة", "Back to the library")}</Link>}
        />
      </div>
    );
  }
  if (!track) {
    return (
      <div className="container-page py-16">
        <EmptyState title={t("error_generic")} description={error || ""} action={<Button onClick={() => load(true)}>{t("retry")}</Button>} />
      </div>
    );
  }

  const isStaffView = !!track.staff_view;
  const unpublished = track.status !== "READY";
  const isQuran = track.audio_type?.id === "recitations";
  const isHadith = track.audio_type?.id === "hadith";
  const subLabel = isQuran ? l("السور والآيات", "Surahs & ayahs") : isHadith ? l("الفصول والأحاديث", "Chapters & hadiths") : l("العنوان الفرعي", "Subtitle");
  const condLabel = isQuran ? l("الرواية", "Riwaya") : isHadith ? l("كتاب الحديث", "Hadith book") : l("المرجع", "Reference");
  const precision = PRECISION_LABEL[track.recording?.precision || ""] || PRECISION_LABEL[""];

  return (
    <div className="container-page space-y-6 py-6 sm:py-8">
      {/* Staff-only unpublished banner */}
      {unpublished && isStaffView && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border-2 border-dashed border-warn/50 bg-warn/10 px-5 py-4">
          <div className="flex items-start gap-3">
            <AlertTriangle size={22} className="mt-0.5 shrink-0 text-warn" />
            <div>
              <div className="font-display text-lg font-bold text-ink">
                {track.status === "DRAFT" ? l("هذا التسجيل مسودة غير منشورة — مرئي لفريق المراجعة فقط", "This recording is an unpublished draft — visible to review staff only") : track.status === "PROCESSING" ? l("هذا التسجيل قيد المعالجة — مرئي لفريق المراجعة فقط", "This recording is still processing — visible to review staff only") : l("فشلت معالجة هذا التسجيل — مرئي لفريق المراجعة فقط", "Processing failed for this recording — visible to review staff only")}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                <StatusBadge status={track.status} staff />
                <span>{l(`الإصدار ${num(track.version, locale)}`, `Version ${track.version}`)}</span>
                {track.failure_reason && <span className="font-mono text-danger ltr">{track.failure_reason}</span>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {track.status === "DRAFT" && <Button size="sm" onClick={() => staffAction("publish")} loading={staffBusy === "publish"} icon={<Send size={14} />}>{l("نشر", "Publish")}</Button>}
            {track.status === "READY" && <Button size="sm" variant="secondary" onClick={() => staffAction("unpublish")} loading={staffBusy === "unpublish"} icon={<XCircle size={14} />}>{l("إلغاء النشر", "Unpublish")}</Button>}
            <Link to={`/${locale}/staff/tracks?edit=${track.id}`} className="btn-secondary btn-sm"><Edit3 size={14} /> {l("تعديل البيانات", "Edit metadata")}</Link>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => nav(-1)} className="btn-ghost btn-sm -ms-2">
          <ArrowLeft size={16} className="rtl:hidden" /> <ArrowRight size={16} className="hidden rtl:inline" /> {t("back")}
        </button>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Link to={to("/browse")} className="hover:text-brand">{t("browse")}</Link>
          {track.audio_type && (
            <>
              <span>/</span>
              <Link to={to(`/browse?audio_type=${track.audio_type.id}`)} className="hover:text-brand">{locale === "ar" ? track.audio_type.name_ar : track.audio_type.name_en}</Link>
            </>
          )}
          {track.genre && track.genre.id !== track.audio_type?.id && (
            <>
              <span>/</span>
              <Link to={to(`/browse?genre=${track.genre.id}`)} className="hover:text-brand">{locale === "ar" ? track.genre.name_ar : track.genre.name_en}</Link>
            </>
          )}
        </div>
      </div>

      {/* Hero */}
      <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="relative overflow-hidden rounded-[2rem] border border-line/70 bg-surface/85 p-5 shadow-soft sm:p-8">
        <div className="pattern-stars pointer-events-none absolute inset-0 opacity-25" />
        <div className="absolute -end-24 -top-24 h-72 w-72 rounded-full bg-gold/15 blur-3xl" />
        <div className="relative grid gap-7 lg:grid-cols-[320px_minmax(0,1fr)]">
          <div className="mx-auto w-full max-w-[320px]">
            <div className="relative">
              <div className="absolute -inset-4 rounded-[2.3rem] bg-gradient-to-br from-gold/25 via-brand/15 to-transparent blur-2xl" />
              <Cover track={track} className="relative w-full shadow-[0_35px_70px_-30px_rgba(0,0,0,0.65)] ring-1 ring-gold/30" rounded="rounded-[1.8rem]" iconSize={54} />
              <div className="absolute start-3 top-3 flex flex-wrap gap-1.5">
                {track.has_lyrics && <span className="rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-goldsoft backdrop-blur"><Mic2 size={11} className="me-1 inline" />{l("كلمات متزامنة معتمدة", "Approved synced lyrics")}</span>}
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <Button onClick={() => (isCurrent ? player.togglePlay() : player.playTrack(track, { queue: [track] }))} icon={isCurrent && player.isPlaying ? <Pause size={18} className="fill-current" /> : <Play size={18} className="fill-current" />} className="h-12">
                {isCurrent && player.isPlaying ? t("pause") : t("play")}
              </Button>
              <FavoriteButton track={track} withLabel onChanged={() => load(false)} />
              <DownloadButton track={track} withLabel />
              <ShareButton track={track} withLabel />
              <RateButton track={track} onChanged={() => load(false)} className="h-12 w-full rounded-full border-line" />
              <AddToPlaylistLabeled track={track} onChanged={() => load(false)} />
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {track.audio_type && <Badge tone="brand">{locale === "ar" ? track.audio_type.name_ar : track.audio_type.name_en || track.audio_type.name_ar}</Badge>}
              {track.genre && track.genre.id !== track.audio_type?.id && <Badge tone="muted">{locale === "ar" ? track.genre.name_ar : track.genre.name_en || track.genre.name_ar}</Badge>}
              <Badge tone="gold">{l(`الإصدار القانوني ${num(track.version, locale)}`, `Canonical version ${track.version}`)}</Badge>
              <StatusBadge status={track.status} staff={isStaffView} />
              {isStaffView && <Badge tone="danger">{l("عرض الفريق", "Staff view")}</Badge>}
            </div>
            <h1 className="mt-3 font-display text-3xl font-bold leading-tight sm:text-4xl">{track.title}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-ink/85">
              <UserRound size={18} className="text-gold" />
              {(track.performers || []).length ? (
                track.performers.map((p, i) => (
                  <React.Fragment key={p.id}>
                    {i > 0 && <span className="text-line">•</span>}
                    <Link to={to(`/performers/${p.id}`)} className="font-semibold transition hover:text-brand">
                      {locale === "ar" ? p.name_ar : p.name_en || p.name_ar}
                    </Link>
                    <span className="text-xs text-muted">({locale === "ar" ? p.role_label_ar : p.role_label_en || p.role_label_ar})</span>
                  </React.Fragment>
                ))
              ) : (
                <span className="text-muted">{l("مؤدٍ غير معروف", "Unknown performer")}</span>
              )}
            </div>
            <p className="mt-4 text-sm leading-8 text-muted">
              {track.subtitle_ref ? (
                <>
                  <span className="font-semibold text-ink/85">{subLabel}:</span> <span className="font-quran text-[22px] leading-[2] text-ink">{track.subtitle_ref}</span>
                </>
              ) : (
                <span>{l("تسجيل صوتي إسلامي منسّق ومراجع بشرياً، ببيانات قانونية مضمّنة في الملف وتوقيع إثبات أصالة.", "A human-reviewed curated Islamic vocal recording with canonical metadata embedded in the file and a signed proof of authenticity.")}</span>
              )}
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-line/80 bg-bg/45 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-muted"><CalendarDays size={14} className="text-gold" /> {l("تاريخ التسجيل — هجري (أم القرى)", "Recording date — Hijri (Umm al-Qura)")}</div>
                <div className="mt-1 text-sm font-bold leading-6">{date.hijri || l("غير محدد", "Unspecified")}</div>
                <div className="mt-0.5 text-[10px] text-muted">{l("الدقة", "Precision")}: {l(...precision)}</div>
              </div>
              <div className="rounded-2xl border border-line/80 bg-bg/45 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-muted"><CalendarDays size={14} className="text-gold" /> {l("تاريخ التسجيل — ميلادي", "Recording date — Gregorian")}</div>
                <div className="mt-1 text-sm font-bold leading-6">{date.gregorian || l("غير محدد", "Unspecified")}</div>
                <div className="mt-0.5 text-[10px] text-muted">{track.recording?.date || "—"}</div>
              </div>
              <div className="rounded-2xl border border-line/80 bg-bg/45 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-muted"><Clock3 size={14} className="text-gold" /> {l("المدة والتشغيل", "Duration & plays")}</div>
                <div className="mt-1 flex items-baseline gap-2 text-sm font-bold"><span className="ltr">{formatDuration(dur, locale)}</span><span className="text-muted">•</span><span>{compactNum(plays, locale)} {l("تشغيل", "plays")}</span></div>
                <div className="mt-0.5 text-[10px] text-muted">{l("المدة التقريبية بالدقائق", "Approx.")}: {l(...((dur > 60 ? [`${num(Math.round(dur / 60), locale)} دقيقة`, `${Math.round(dur / 60)} min`] : [`${num(Math.round(dur), locale)} ثانية`, `${Math.round(dur)} sec`]) as [string, string]))}</div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-1.5">
              {track.maqamat?.map((m) => (
                <span key={m} className="rounded-full border border-gold/35 bg-gold/10 px-3 py-1 text-xs font-semibold text-gold">{l("مقام", "Maqam")} {m}</span>
              ))}
              {(track.tags || []).map((tg) => (
                <Link key={tg} to={to(`/browse?tag=${encodeURIComponent(tg)}`)} className="rounded-full border border-line bg-surface px-3 py-1 text-xs text-muted transition hover:border-gold/50 hover:text-gold">#{tg}</Link>
              ))}
            </div>

            <div className="mt-5 rounded-2xl bg-surface2/60 p-4">
              <Waveform
                trackId={track.id}
                url={track.waveform_url || undefined}
                progress={progress}
                height={54}
                bars={96}
                activeClass="bg-gold"
                inactiveClass="bg-line"
                onSeek={(r) => {
                  const target = r * (dur || 1);
                  if (isCurrent) player.seek(target);
                  else player.playTrack(track, { queue: [track], startAt: target });
                }}
              />
              <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums text-muted">
                <span dir="ltr">{isCurrent ? formatDuration(player.currentTime, locale) : formatDuration(0, locale)}</span>
                <span>{l("اضغط على الموجة للتشغيل من الموضع المحدد", "Click the waveform to play from that point")}</span>
                <span dir="ltr">{formatDuration(dur, locale)}</span>
              </div>
            </div>
          </div>
        </div>
      </motion.section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {/* Lyrics */}
          <section className="panel p-5 sm:p-6">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="grid h-10 w-10 place-items-center rounded-2xl bg-brand/12 text-brand"><Mic2 size={20} /></div>
                <div>
                  <h2 className="font-display text-xl font-bold">{t("lyrics")}</h2>
                  <p className="text-xs text-muted">{l("كلمات معتمدة ومضمّنة في الملف الرئيسي • اضغط أي سطر للانتقال إلى توقيته", "Approved lyrics embedded in the master • click any line to seek to its timing")}</p>
                </div>
              </div>
              {track.has_lyrics && <Badge tone="success"><CheckCircle2 size={12} /> {l("معتمدة", "Approved")}</Badge>}
            </div>
            {track.has_lyrics ? (
              <LyricsPanel track={track} heightClass="max-h-[56vh]" />
            ) : (
              <div className="mt-4 flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
                <Mic2 size={24} className="text-gold" />
                {t("no_lyrics")}
                {isStaffView && <Link to={`/${locale}/staff/lyrics/${track.id}`} className="btn-secondary btn-sm mt-2">{l("فتح مولّد الكلمات ومراجعتها", "Open lyrics generator & review")}</Link>}
              </div>
            )}
          </section>

          <PrivateNotePanel track={track} onRefresh={() => load(false)} />

          {/* Correction CTA */}
          <section className="panel flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-gold/15 text-gold"><PencilLine size={19} /></div>
              <div>
                <h3 className="font-display text-lg font-bold">{l("لاحظت خطأ في البيانات؟", "Spotted a metadata error?")}</h3>
                <p className="mt-1 max-w-xl text-xs leading-6 text-muted">{l("أرسل طلب تصحيح مع الحقول المقترحة وسبب التصحيح والأدلة. تراجع الطلبات لجنة بشرية، ولكل طلب سجل تدقيق خاص، وعند الاعتماد يزيد إصدار التسجيل.", "Send a correction request with proposed fields, rationale and evidence. Requests are reviewed by humans, each has its own audit trail, and approval increments the track version.")}</p>
              </div>
            </div>
            <Button variant="secondary" onClick={() => setCorrectionOpen(true)} icon={<PencilLine size={16} />}>{l("طلب تصحيح", "Request correction")}</Button>
          </section>
        </div>

        <div className="space-y-6">
          {/* Canonical metadata */}
          <section className="panel p-5">
            <div className="flex items-center gap-2.5">
              <div className="grid h-10 w-10 place-items-center rounded-2xl bg-brand/12 text-brand"><ShieldCheck size={20} /></div>
              <div>
                <h2 className="font-display text-lg font-bold">{l("البيانات القانونية المضمّنة", "Embedded canonical metadata")}</h2>
                <p className="text-[11px] text-muted">{l("مكتوبة داخل الملف الرئيسي ومحمية بالتوقيع", "Written inside the master and protected by the signature")}</p>
              </div>
            </div>
            <div className="mt-3">
              <InfoRow label={l("العنوان", "Title")}>{track.title}</InfoRow>
              <InfoRow label={l("المؤدون", "Performers")}>{performerLine(track, locale) || "—"}</InfoRow>
              <InfoRow label={l("التصنيف الأخص", "Most-specific genre")}>{track.genre ? (locale === "ar" ? track.genre.name_ar : track.genre.name_en || track.genre.name_ar) : "—"}</InfoRow>
              <InfoRow label={l("نوع الصوت", "Audio type")}>{track.audio_type ? (locale === "ar" ? track.audio_type.name_ar : track.audio_type.name_en || track.audio_type.name_ar) : "—"}</InfoRow>
              <InfoRow label={l("مكان التسجيل", "Recording place")}>
                {track.place ? (
                  <span>
                    {locale === "ar" ? track.place.display_ar : track.place.display_en}
                    {track.location_category && <span className="mt-1 block text-xs text-muted">{l("فئة المكان", "Location category")}: {locale === "ar" ? track.location_category.name_ar : track.location_category.name_en || track.location_category.name_ar}</span>}
                    {track.location_link && <a href={track.location_link} target="_blank" rel="noreferrer noopener" className="link mt-1 inline-flex items-center gap-1 text-xs"><MapPin size={12} />{l("فتح الموقع على الخريطة", "Open location link")}</a>}
                  </span>
                ) : (
                  <span className="text-muted">{l("غير معروف", "Unknown")}</span>
                )}
              </InfoRow>
              <InfoRow label={l("المقامات", "Maqamat")}>{track.maqamat?.length ? track.maqamat.join("، ") : "—"}</InfoRow>
              {(track.lyricists || []).length > 0 && <InfoRow label={l("كاتب الكلمات", "Lyricist")}>{track.lyricists.join("، ")}</InfoRow>}
              {track.subtitle_ref && <InfoRow label={subLabel}><span className="font-quran text-[19px] leading-[2]">{track.subtitle_ref}</span></InfoRow>}
              {track.riwaya_or_conductor && <InfoRow label={condLabel}>{track.riwaya_or_conductor}</InfoRow>}
              <InfoRow label={l("تاريخ التسجيل", "Recording date")}>{date.long || "—"} <span className="text-xs text-muted">({l(...precision)})</span></InfoRow>
              <InfoRow label={l("رقم الإصدار القانوني", "Canonical track version")}>{num(track.version, locale)}</InfoRow>
              <InfoRow label={l("رقم القرص / علم المجموعة", "Disc number / compilation")}>{num(1, locale)} / {l("نعم", "Yes")}</InfoRow>
              <InfoRow label={l("حقوق النشر القانونية", "Canonical copyright")}>Tahbeer</InfoRow>
            </div>
            <p className="mt-3 rounded-2xl bg-surface2/60 p-3 text-[11px] leading-5 text-muted">{l("تُكتب هذه الحقول بالعربية في الوسوم القياسية للحاوية، بصرف النظر عن لغة الواجهة. حقوق النشر ليست دليل أصالة ولا تدخل في التوقيع.", "These values are stored in Arabic in standard container tags regardless of UI language. Copyright is a display field and never a provenance marker.")}</p>
          </section>

          {/* Platform-only data */}
          <section className="panel p-5">
            <div className="flex items-center gap-2.5">
              <div className="grid h-10 w-10 place-items-center rounded-2xl bg-gold/15 text-gold"><Tag size={19} /></div>
              <div>
                <h2 className="font-display text-lg font-bold">{l("بيانات المنصة فقط", "Platform-only data")}</h2>
                <p className="text-[11px] text-muted">{l("لا تُضمَّن في الملفات الرئيسية ولا تدخل في التوقيع", "Never embedded in masters and excluded from the signature")}</p>
              </div>
            </div>
            <div className="mt-3 space-y-3 text-sm">
              <div>
                <div className="text-xs font-semibold text-muted">{l("الوسوم المخصصة (للاكتشاف)", "Custom tags (for discovery)")}</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(track.tags || []).length ? track.tags!.map((tg) => <span key={tg} className="chip">#{tg}</span>) : <span className="text-xs text-muted">{l("لا توجد وسوم", "No tags")}</span>}
                </div>
              </div>
              <div className="grid gap-2 text-xs text-muted">
                <div>{l("المعرّف الثابت", "Stable track identity")}: <span className="font-mono text-ink/80 ltr">{track.id}</span></div>
                <div>{l("تاريخ الإضافة", "Upload date")}: {formatDateTime(track.upload_date, locale)}</div>
                <div>{l("المشغّلات (استماعات محسوبة عند ١٠ ثوانٍ)", "Play count (counted at 10 seconds)")}: {num(plays, locale)}</div>
              </div>
              <p className="rounded-2xl bg-surface2/60 p-3 text-[11px] leading-5 text-muted">{l("تقييمك وملاحظتك الخاصان بك يظهران في اللوحة المجاورة ولا يظهران لأي مستخدم آخر، ولا يُكتبان في الملفات الرئيسية.", "Your private rating and note appear in the panel beside this one, never to other users, and are never written into masters.")}</p>
            </div>
          </section>

          {/* Staff panel */}
          {isStaffView && (
            <section className="panel border-dashed p-5">
              <div className="flex items-center gap-2.5">
                <div className="grid h-10 w-10 place-items-center rounded-2xl bg-danger/10 text-danger"><ShieldCheck size={20} /></div>
                <div>
                  <h2 className="font-display text-lg font-bold">{l("أدوات الفريق", "Staff tools")}</h2>
                  <p className="text-[11px] text-muted">{l("إجراءات المراجعة والنشر — مرئية فقط بجلسة الفريق", "Review and publishing actions — staff session only")}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {track.status === "DRAFT" && <Button size="sm" onClick={() => staffAction("publish")} loading={staffBusy === "publish"} icon={<Send size={14} />}>{l("نشر", "Publish")}</Button>}
                {track.status === "READY" && <Button size="sm" variant="secondary" onClick={() => staffAction("unpublish")} loading={staffBusy === "unpublish"} icon={<XCircle size={14} />}>{l("إلغاء النشر", "Unpublish")}</Button>}
                <Link to={`/${locale}/staff/tracks?edit=${track.id}`} className="btn-secondary btn-sm"><Edit3 size={14} /> {l("تعديل البيانات", "Edit metadata")}</Link>
                <Link to={`/${locale}/staff/lyrics/${track.id}`} className="btn-secondary btn-sm"><Mic2 size={14} /> {l("محرر الكلمات", "Lyrics editor")}</Link>
                <Button size="sm" variant="secondary" onClick={() => staffAction("generate-lyrics")} loading={staffBusy === "generate-lyrics"} disabled={(track.lyrics_status || track.staff_lyrics?.status) === "APPROVED"} icon={<Sparkles size={14} />}>{l("توليد كلمات", "Generate lyrics")}</Button>
                <Button size="sm" variant="secondary" onClick={() => staffAction("retag")} loading={staffBusy === "retag"} icon={<RefreshCw size={14} />}>{l("إعادة وسم", "Re-tag")}</Button>
              </div>
              <div className="mt-4 space-y-2">
                <InfoRow label={l("الحالة / الإصدار", "Status / version")}><StatusBadge status={track.status} staff /> <span className="ms-2">v{num(track.version, locale)}</span></InfoRow>
                {track.failure_reason && <InfoRow label={l("سبب الفشل", "Failure reason")}><span className="text-danger">{track.failure_reason}</span></InfoRow>}
                <InfoRow label={l("بصمة المحتوى", "Content fingerprint")} mono>{track.content_fingerprint || "—"}</InfoRow>
                <InfoRow label={l("البصمة الصوتية", "Acoustic fingerprint")} mono>{track.acoustic_fingerprint ? String(track.acoustic_fingerprint).slice(0, 64) + (String(track.acoustic_fingerprint).length > 64 ? "…" : "") : "—"}</InfoRow>
                <InfoRow label={l("الصيغة / الحجم", "Format / size")}>{track.format || "—"} • {formatBytes(track.file_size, locale)}</InfoRow>
                {track.upload_id && <InfoRow label={l("طلب الرفع", "Upload request")} mono><Link className="link" to={`/${locale}/staff/uploads/${track.upload_id}`}>{track.upload_id}</Link></InfoRow>}
              </div>
              {(track.versions || []).length > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-xs font-bold text-muted">{l("سجل الإصدارات", "Version history")}</div>
                  <ul className="space-y-1.5">
                    {track.versions.slice(0, 6).map((v: any, i: number) => (
                      <li key={i} className="flex items-start gap-2 rounded-xl bg-surface2/60 px-3 py-2 text-xs">
                        <span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 font-bold text-gold">v{num(v.version, locale)}</span>
                        <span className="min-w-0 flex-1 leading-5 text-ink/80">{v.summary || v.change_kind}</span>
                        <span className="shrink-0 text-[10px] text-muted">{timeAgo(v.created_at, locale)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {track.staff_lyrics && (
                <div className="mt-4 rounded-2xl bg-surface2/60 p-3 text-xs leading-6">
                  <span className="font-bold text-muted">{l("حالة الكلمات", "Lyrics status")}:</span>{" "}
                  {track.staff_lyrics.status === "APPROVED" ? l("معتمدة ومضمّنة", "Approved & embedded") : l("مسودة بانتظار المراجعة", "Draft pending review")} • {l(`${num(track.staff_lyrics.segment_count, locale)} مقطعاً`, `${track.staff_lyrics.segment_count} segments`)}
                  {track.staff_lyrics.confidence != null && <> • {l("الثقة", "Confidence")}: {num(Math.round(track.staff_lyrics.confidence * 100), locale)}%</>}
                </div>
              )}
            </section>
          )}

          {/* Browse links */}
          <section className="panel p-5">
            <h3 className="font-display text-lg font-bold">{l("استكشف المزيد", "Explore more")}</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              {track.audio_type && <Link to={to(`/browse?audio_type=${track.audio_type.id}`)} className="chip hover:border-gold/60 hover:text-gold">{l("المزيد من", "More in")} {locale === "ar" ? track.audio_type.name_ar : track.audio_type.name_en}</Link>}
              {track.genre && <Link to={to(`/browse?genre=${track.genre.id}`)} className="chip hover:border-gold/60 hover:text-gold">{locale === "ar" ? track.genre.name_ar : track.genre.name_en}</Link>}
              {(track.performers || []).slice(0, 3).map((p) => (
                <Link key={p.id} to={to(`/browse?performer=${p.id}`)} className="chip hover:border-gold/60 hover:text-gold">{l("تسجيلات", "Recordings by")} {locale === "ar" ? p.name_ar : p.name_en || p.name_ar}</Link>
              ))}
              {track.place && <Link to={to(`/browse?city=${encodeURIComponent(track.place.city_ar)}`)} className="chip hover:border-gold/60 hover:text-gold">{l("تسجيلات", "Recordings from")} {locale === "ar" ? track.place.city_ar : track.place.city_en}</Link>}
              {isQuran && track.riwaya && <Link to={to(`/browse?riwaya=${track.riwaya.id}`)} className="chip hover:border-gold/60 hover:text-gold">{l("رواية", "Riwaya")} {track.riwaya.name_ar}</Link>}
            </div>
          </section>
        </div>
      </div>

      {correctionOpen && <CorrectionModal open={correctionOpen} onClose={() => setCorrectionOpen(false)} track={track} />}
    </div>
  );
}

// Labeled add-to-playlist button opening the shared modal.
function AddToPlaylistLabeled({ track, onChanged }: { track: Track; onChanged?: () => void }) {
  const { l, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        className="h-12"
        icon={<ListMusic size={16} />}
        onClick={() => {
          if (!user) {
            toast(l("سجّل الدخول لإضافة التسجيلات إلى قوائم التشغيل.", "Sign in to add recordings to playlists."), "info");
            nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
            return;
          }
          setOpen(true);
        }}
      >
        {l("قائمة تشغيل", "Playlist")}
      </Button>
      {open && <AddToPlaylistModal open={open} onClose={() => setOpen(false)} track={track} onChanged={onChanged} />}
    </>
  );
}
