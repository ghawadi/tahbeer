import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, ArrowLeft, CheckCircle2, Clock, FileAudio, FileText, ImagePlus, ListMusic, Loader2, Music2, Play, RotateCcw, ShieldCheck, UploadCloud, X, XCircle } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useToast } from "../context/AppContexts";
import { errText, get, post, type Track } from "../lib/api";
import { formatBytes, formatDateTime, formatDuration, num, timeAgo } from "../lib/format";
import { uploadWithProgress } from "../lib/api";
import { Badge, Button, Cover, EmptyState, Field, PageLoader, StatusBadge, Tabs, cn } from "../components/ui";
import { PerformersInput, PlaceInput, RecordingDateInput } from "../components/inputs";

const ACCEPT = ".mp3,.m4a,.flac,.wav,.ogg,.aac,.mp4,audio/mpeg,audio/mp4,audio/flac,audio/wav,audio/ogg,audio/aac,video/mp4";

export function UploadPage() {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [options, setOptions] = useState<any | null>(null);
  const [config, setConfig] = useState<any | null>(null);
  const [title, setTitle] = useState("");
  const [genreId, setGenreId] = useState("");
  const [performerNames, setPerformerNames] = useState<string[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [recDate, setRecDate] = useState("");
  const [lyricists, setLyricists] = useState("");
  const [hadithBook, setHadithBook] = useState("");
  const [notes, setNotes] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileDuration, setFileDuration] = useState<number | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [artFile, setArtFile] = useState<File | null>(null);
  const [artPreview, setArtPreview] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const artRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    get("/api/options").then(setOptions).catch(() => undefined);
    get("/api/config").then(setConfig).catch(() => undefined);
  }, []);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  useEffect(() => () => { if (artPreview) URL.revokeObjectURL(artPreview); }, [artPreview]);

  // Cleanup preview URL whenever a new file is selected.
  const replaceFile = (f: File | null) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(f ? URL.createObjectURL(f) : null);
    setFileDuration(null);
    setFile(f);
    setFileError(null);
  };
  const replaceArt = (f: File | null) => {
    if (artPreview) URL.revokeObjectURL(artPreview);
    setArtPreview(f ? URL.createObjectURL(f) : null);
    setArtFile(f);
  };

  const acceptFile = (f: File | null) => {
    if (!f) return;
    const maxMb = Number(config?.upload_max_mb) || 500;
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    const allowed = ["mp3", "m4a", "flac", "wav", "ogg", "aac", "mp4"];
    if (!allowed.includes(ext)) {
      setFileError(l(`نوع الملف «.${ext}» غير مدعوم. الصيغ المدعومة: MP3 وM4A وFLAC وWAV وOGG وAAC وMP4.`, `.${ext} files are not supported. Supported formats: MP3, M4A, FLAC, WAV, OGG, AAC and MP4.`));
      replaceFile(null);
      return;
    }
    if (f.size > maxMb * 1024 * 1024) {
      setFileError(l(`حجم الملف ${formatBytes(f.size, locale)} يتجاوز الحد ${num(maxMb, locale)} م.ب.`, `File size ${formatBytes(f.size, locale)} exceeds the ${maxMb} MB limit.`));
      replaceFile(null);
      return;
    }
    if (f.size === 0) {
      setFileError(l("الملف فارغ.", "The file is empty."));
      replaceFile(null);
      return;
    }
    replaceFile(f);
  };

  const acceptArt = (f: File | null) => {
    if (!f) {
      replaceArt(null);
      return;
    }
    if (!["image/jpeg", "image/png"].includes(f.type)) {
      toast(l("الصورة يجب أن تكون JPEG أو PNG.", "Artwork must be JPEG or PNG."), "error");
      return;
    }
    if (f.size > (Number(config?.max_artwork_bytes) || 5 * 1024 * 1024)) {
      toast(l("حجم الصورة يتجاوز 5 م.ب.", "Artwork exceeds 5 MB."), "error");
      return;
    }
    replaceArt(f);
  };

  const genres = options?.genres || [];
  const genreGroups = useMemo(() => {
    const roots = genres.filter((g: any) => !g.parent_id);
    return roots.map((r: any) => ({ root: r, items: genres.filter((g: any) => g.id !== r.id && (g.path_ar || "").startsWith((r.path_ar || r.name_ar) + " /")) }));
  }, [genres]);
  const selectedGenre = genres.find((g: any) => g.id === genreId);
  const rootId = selectedGenre ? (genreGroups.find((gr: any) => gr.root.id === selectedGenre.id)?.root.id || genreGroups.find((gr: any) => gr.items.some((x: any) => x.id === selectedGenre.id))?.root.id) : null;
  const isLyricistType = rootId === "nasheeds" || rootId === "hidaa";
  const isHadith = rootId === "hadith";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError(l("العنوان مطلوب.", "Title is required."));
      return;
    }
    if (!genreId) {
      setError(l("اختر نوع الصوت / التصنيف.", "Choose an audio type / genre."));
      return;
    }
    if (!file) {
      setError(l("اختر ملفاً صوتياً.", "Choose an audio file."));
      return;
    }
    setBusy(true);
    setProgress(0);
    const form = new FormData();
    form.append("audio", file);
    form.append("title", title.trim());
    form.append("genre_id", genreId);
    form.append("performer_names", JSON.stringify(performerNames));
    form.append("place_name", placeName.trim());
    form.append("recording_date", recDate.trim());
    form.append("lyricists", JSON.stringify(isLyricistType ? lyricists.split(/[,،]/).map((s) => s.trim()).filter(Boolean) : []));
    form.append("hadith_book", isHadith ? hadithBook.trim() : "");
    form.append("notes", notes.trim());
    if (!user) form.append("contact_email", contactEmail.trim());
    if (artFile) form.append("artwork", artFile);
    try {
      const d = await uploadWithProgress<{ upload: any; access_token?: string | null }>("/api/uploads", form, (p) => setProgress(p));
      if (d?.access_token && d?.upload?.id) {
        try {
          const raw = localStorage.getItem("tb-my-uploads");
          const saved = raw ? JSON.parse(raw) : [];
          const next = [{ id: d.upload.id, token: d.access_token }, ...(Array.isArray(saved) ? saved : []).filter((x: any) => x?.id !== d.upload.id)].slice(0, 30);
          localStorage.setItem("tb-my-uploads", JSON.stringify(next));
        } catch {
          /* ignore storage failures */
        }
      }
      toast(
        user
          ? l("وصل طلب الرفع إلى فريق المراجعة. ستتابع حالته في «مرفوعاتي».", "Your upload request reached the review team. Track its status in My Uploads.")
          : l("وصل طلب الرفع إلى فريق المراجعة. يمكنك متابعة حالته في «مرفوعاتي» من هذا المتصفح.", "Your upload request reached the review team. You can track its status in My Uploads on this browser."),
        "success"
      );
      nav(to("/my-uploads"));
    } catch (err) {
      setError(errText(err, locale));
      setBusy(false);
    }
  };

  const maxMb = Number(config?.upload_max_mb) || 500;

  return (
    <div className="container-page py-7">
      <div className="mb-6">
        <div className="kicker"><UploadCloud size={14} /> {l("المساهمة في المكتبة", "Contribute to the library")}</div>
        <h1 className="mt-1 font-display text-3xl font-bold sm:text-4xl">{l("ارفع تسجيلاً للمراجعة", "Submit a recording for review")}</h1>
        <p className="mt-2 max-w-3xl text-sm leading-7 text-muted">{l("ارفع ملفاً صوتياً بصيغة مدعومة — بحسابك أو كضيف بدون تسجيل. يُحفظ الملف في حجر خاص، ويحلله النظام تلقائياً، ثم يراجعه فريق التحرير قبل النشر. لا يُنشر أي شيء تلقائياً.", "Upload a supported audio file — with your account or as a guest without signing up. The file is stored in a private quarantine, analysed automatically, then reviewed by our editorial team before publishing. Nothing publishes automatically.")}</p>
      </div>

      <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          {/* Audio file */}
          <section className="panel p-5">
            <h2 className="mb-1 font-display text-lg font-bold">{l("1. الملف الصوتي", "1. Audio file")}</h2>
            <p className="mb-4 text-xs text-muted">{l(`الصيغ المدعومة: MP3، M4A، FLAC، WAV، OGG، AAC، MP4 — بحد أقصى ${num(maxMb, locale)} م.ب. يُتحقق من النوع الحقيقي للملف لا من امتداده.`, `Supported: MP3, M4A, FLAC, WAV, OGG, AAC, MP4 — up to ${maxMb} MB. Real file type is verified, not the extension.`)}</p>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); acceptFile(e.dataTransfer.files?.[0] || null); }}
              className={cn("relative flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed p-7 text-center transition", file ? "border-brand/50 bg-brand/[0.04]" : "border-line bg-bg/40 hover:border-gold/50 hover:bg-surface2/40")}
            >
              <div className="grid h-14 w-14 place-items-center rounded-2xl bg-brand/12 text-brand">{file ? <FileAudio size={26} /> : <UploadCloud size={26} />}</div>
              {file ? (
                <>
                  <div className="font-bold text-ink">{file.name}</div>
                  <div className="text-xs text-muted">{formatBytes(file.size, locale)} {fileDuration ? `• ${formatDuration(fileDuration, locale)}` : ""}</div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => fileRef.current?.click()}><RotateCcw size={14} /> {l("استبدال الملف", "Replace file")}</button>
                    <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => replaceFile(null)}><X size={14} /> {l("إزالة", "Remove")}</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="font-bold">{l("اسحب الملف الصوتي هنا أو اختره من جهازك", "Drag your audio file here or choose one from your device")}</div>
                  <p className="text-xs text-muted">{l("يبقى الملف على جهازك في المعاينة حتى تضغط إرسال.", "The file stays on your device for preview until you submit.")}</p>
                  <button type="button" className="btn-primary btn-sm" onClick={() => fileRef.current?.click()}><UploadCloud size={15} /> {l("اختيار ملف صوتي", "Choose audio file")}</button>
                </>
              )}
              <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => { acceptFile(e.target.files?.[0] || null); e.currentTarget.value = ""; }} />
            </div>
            {fileError && <p className="mt-3 flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertCircle size={15} className="mt-1 shrink-0" /> {fileError}</p>}
            {file && previewUrl && (
              <div className="mt-4 rounded-2xl border border-line bg-bg/50 p-3">
                <div className="mb-2 text-xs font-bold text-muted">{l("معاينة محلية قبل الإرسال", "Local preview before submission")}</div>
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

          {/* Metadata */}
          <section className="panel space-y-4 p-5">
            <div>
              <h2 className="font-display text-lg font-bold">{l("2. البيانات الأساسية", "2. Basic metadata")}</h2>
              <p className="mt-1 text-xs leading-6 text-muted">{l("املأ ما تعرفه بدقة؛ سيراجع فريق التحرير البيانات المضمّنة ويضبط المراجع القرآنية أو الحديثية والتنسيق النهائي أثناء المراجعة.", "Fill in what you know accurately; our editors will review the embedded metadata and set Quran/Hadith references and final formatting during review.")}</p>
            </div>
            <Field label={l("العنوان", "Title")} required>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder={l("مثال: سورة الفاتحة — تراويح المسجد الحرام", "e.g. Surah Al-Fatihah — Taraweeh at the Grand Mosque")} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={l("نوع التسجيل", "Recording type")} required>
                <select className="input" value={genreId} onChange={(e) => setGenreId(e.target.value)}>
                  <option value="">{l("اختر النوع…", "Choose a type…")}</option>
                  {genres.map((g: any) => (
                    <option key={g.id} value={g.id}>{locale === "ar" ? g.name_ar : g.name_en || g.name_ar}</option>
                  ))}
                </select>
              </Field>
              <Field group label={l("مكان التسجيل (اختياري)", "Recording place (optional)")}>
                <PlaceInput value={placeName} onChange={setPlaceName} options={options?.places || []} placeholder={l("اكتب اسم المكان أو اختر من القائمة…", "Type the place name or choose from the list…")} />
              </Field>
            </div>
            <Field group label={l("المؤدون", "Performers")}>
              <PerformersInput value={performerNames} onChange={setPerformerNames} options={options?.performers || []} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field group label={l("تاريخ التسجيل (اختياري)", "Recording date (optional)")}>
                <RecordingDateInput value={recDate} onChange={setRecDate} locale={locale} />
              </Field>
              {isLyricistType && (
                <Field label={l("كاتب الكلمات (للأناشيد والحداء)", "Lyricist (nasheeds & hidaa)")}>
                  <input className="input" value={lyricists} onChange={(e) => setLyricists(e.target.value)} placeholder={l("اسم أو أسماء مفصولة بفاصلة", "Name(s), comma-separated")} />
                </Field>
              )}
              {isHadith && (
                <Field label={l("كتاب الحديث (إن وُجد)", "Hadith book (if known)")}>
                  <input className="input" value={hadithBook} onChange={(e) => setHadithBook(e.target.value)} maxLength={200} placeholder={l("مثال: كتاب الإيمان", "e.g. كتاب الإيمان")} />
                </Field>
              )}
            </div>
            <Field label={l("ملاحظات للمراجعين (اختياري)", "Notes for reviewers (optional)")}>
              <textarea className="input min-h-[80px]" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder={l("معلومات مفيدة عن التسجيل أو المصدر أو المؤدي…", "Helpful context about the recording, source or performer…")} />
            </Field>
          </section>
        </div>

        {/* Aside */}
        <aside className="space-y-5">
          <section className="panel p-5">
            <h2 className="mb-3 font-display text-lg font-bold">{l("3. صورة الغلاف (اختيارية)", "3. Artwork (optional)")}</h2>
            <div className="flex items-center gap-4">
              <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-2xl border border-line bg-surface2">
                {artPreview ? <img src={artPreview} alt="" className="h-full w-full object-cover" /> : <div className="pattern-stars grid h-full w-full place-items-center text-gold"><ImagePlus size={26} /></div>}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs leading-6 text-muted">{l("JPEG أو PNG حتى 5 م.ب. تُضمَّن بايتات الصورة كما هي دون إعادة ترميز.", "JPEG or PNG up to 5 MB. Image bytes are embedded unchanged without re-encoding.")}</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary btn-sm" onClick={() => artRef.current?.click()}><ImagePlus size={14} /> {artFile ? l("استبدال", "Replace") : l("اختيار صورة", "Choose image")}</button>
                  {artFile && <button type="button" className="btn-ghost btn-sm text-danger" onClick={() => { replaceArt(null); if (artRef.current) artRef.current.value = ""; }}>{l("إزالة", "Remove")}</button>}
                </div>
                <input ref={artRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => acceptArt(e.target.files?.[0] || null)} />
              </div>
            </div>
          </section>

          <section className="panel p-5">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold"><ShieldCheck size={19} className="text-gold" /> {l("ماذا يحدث بعد الإرسال؟", "What happens after submission?")}</h2>
            <ol className="mt-3 space-y-3 text-xs leading-6 text-muted">
              {[
                l("يُحفظ الملف في حجر خاص ولا يظهر للعامة.", "The file is stored in private quarantine and never shown publicly."),
                l("يفحصه النظام تلقائياً: الصيغة، المدة، الموجة، البصمات، ونسخ أولي للكلمات واقتراحات السور والمقام.", "Automation probes it: format, duration, waveform, fingerprints, draft transcription and surah/maqam suggestions."),
                l("يراجع فريق التحرير البيانات والتصنيف والكلمات المتزامنة، ثم يوافق أو يرفض مع سبب.", "Our editorial team reviews metadata, classification and lyrics, then approves or rejects with a reason."),
                l("عند الموافقة يُعالَج الملف الرئيسي ويُوقَّع ويظهر في المكتبة، وتصلك إشعاراتك إن كان لديك حساب أو ترى النتيجة في «مرفوعاتي».", "On approval the master is processed, signed and published; account holders receive notifications, and guests can see the result in My Uploads."),
              ].map((txt, i) => (
                <li key={i} className="flex gap-2.5"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-gold/15 text-[11px] font-bold text-gold">{num(i + 1, locale)}</span><span>{txt}</span></li>
              ))}
            </ol>
          </section>

          <section className="panel p-5">
            {!user && (
              <div className="mb-3">
                <Field
                  label={l("بريدك للتواصل (اختياري)", "Contact email (optional)")}
                  hint={l("نستخدمه فقط لإبلاغك عند مراجعة الطلب، ويبقى خاصاً بالفريق.", "Used only to let you know when the request is reviewed, and visible only to staff.")}
                >
                  <input type="email" className="input ltr" dir="ltr" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="name@example.com" maxLength={200} />
                </Field>
              </div>
            )}
            {error && <p className="mb-3 flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertCircle size={15} className="mt-1 shrink-0" /> {error}</p>}
            {busy && (
              <div className="mb-3">
                <div className="mb-1.5 flex justify-between text-xs font-semibold"><span>{l("جارٍ الرفع…", "Uploading…")}</span><span>{num(progress, locale)}%</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-gold transition-[width]" style={{ width: `${progress}%` }} /></div>
              </div>
            )}
            <Button type="submit" className="h-12 w-full" loading={busy} icon={<UploadCloud size={18} />}>{busy ? l("جارٍ الإرسال…", "Submitting…") : l("إرسال طلب الرفع للمراجعة", "Submit upload for review")}</Button>
            {user ? (
              <p className="mt-2.5 text-center text-[11px] leading-5 text-muted">{l("يرسل الطلب باسم حسابك: ", "Submitted as: ")}<span className="font-semibold text-ink/80" dir="ltr">{user.email}</span></p>
            ) : (
              <p className="mt-2.5 text-center text-[11px] leading-5 text-muted">{l("ترفع كضيف بدون حساب. تُحفظ حالتك في هذا المتصفح لمتابعتها من «مرفوعاتي».", "You are uploading as a guest without an account. Your status is kept in this browser for My Uploads.")}</p>
            )}
          </section>
        </aside>
      </form>
    </div>
  );
}

export function MyUploadsPage() {
  const { t, l, locale, to } = useI18n();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const [status, setStatus] = useState("ALL");
  const [data, setData] = useState<any | null>(null);
  const [options, setOptions] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (authLoading) return;
    setLoading(true);
    try {
      if (user) {
        const d = await get(`/api/uploads/mine?status=${status}`);
        setData(d);
        return;
      }
      let saved: { id: string; token: string }[] = [];
      try {
        const raw = JSON.parse(localStorage.getItem("tb-my-uploads") || "[]");
        saved = Array.isArray(raw) ? raw.filter((x: any) => x?.id && x?.token).slice(0, 30) : [];
      } catch {
        saved = [];
      }
      if (!saved.length) {
        setData({ items: [], counts: {}, status });
        return;
      }
      const results = await Promise.allSettled(saved.map((s) => get(`/api/uploads/${encodeURIComponent(s.id)}?token=${encodeURIComponent(s.token)}`)));
      const all: any[] = [];
      const stillValid: { id: string; token: string }[] = [];
      results.forEach((r, i) => {
        if (r.status === "fulfilled" && r.value?.upload) {
          all.push(r.value.upload);
          stillValid.push(saved[i]);
        }
      });
      try {
        localStorage.setItem("tb-my-uploads", JSON.stringify(stillValid));
      } catch {
        /* ignore storage failures */
      }
      const counts: Record<string, number> = {};
      for (const it of all) counts[it.status] = (counts[it.status] || 0) + 1;
      setData({ items: status === "ALL" ? all : all.filter((it) => it.status === status), counts, status });
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [user, status, authLoading, toast, locale]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    get("/api/options").then(setOptions).catch(() => undefined);
  }, []);

  const genreName = (id: string | null) => {
    const g = (options?.genres || []).find((x: any) => x.id === id);
    return g ? (locale === "ar" ? g.name_ar : g.name_en || g.name_ar) : id || "—";
  };
  const items = data?.items || [];
  const counts = data?.counts || {};
  const tabs = [
    { id: "ALL", label: l("الكل", "All") },
    { id: "PENDING", label: l("قيد الانتظار", "Pending"), count: counts.PENDING || 0 },
    { id: "APPROVED", label: l("المعتمدة", "Approved"), count: counts.APPROVED || 0 },
    { id: "REJECTED", label: l("المرفوضة", "Rejected"), count: counts.REJECTED || 0 },
  ];

  if (authLoading) return <PageLoader />;
  return (
    <div className="container-page py-7">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="kicker"><ListMusic size={14} /> {l("سجل مساهماتك", "Your contribution history")}</div>
          <h1 className="mt-1 font-display text-3xl font-bold sm:text-4xl">{t("my_uploads")}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-7 text-muted">{user ? l("تابع حالة طلبات الرفع: قيد الانتظار، معتمدة، أو مرفوضة مع سبب الرفض. عند الموافقة تُعالَج التسجيلات وتظهر في المكتبة.", "Track your upload requests: pending, approved, or rejected with the reason. Approved recordings are processed and published to the library.") : l("تابع حالة طلبات الرفع المرسلة كضيف من هذا المتصفح. يمكنك أيضاً إنشاء حساب لربط الطلبات بحسابك وتصلك الإشعارات.", "Track guest upload requests sent from this browser. You can also create an account so requests are linked to it and notifications reach you.")}</p>
          {!user && (
            <p className="mt-2 rounded-2xl border border-gold/30 bg-gold/[0.07] px-3.5 py-2 text-xs leading-6 text-muted">
              {l("تُحفظ طلبات الضيوف في هذا المتصفح فقط؛ ارفع من نفس المتصفح لمتابعة حالتها.", "Guest requests are kept in this browser only; upload from the same browser to track their status.")}
            </p>
          )}
        </div>
        <Link to={to("/upload")} className="btn-gold h-11"><UploadCloud size={17} /> {l("رفع تسجيل جديد", "Upload a new recording")}</Link>
      </div>
      <Tabs tabs={tabs} value={status} onChange={setStatus} className="mb-5 w-fit" />
      {loading && !data ? (
        <PageLoader />
      ) : !items.length ? (
        <EmptyState
          icon={<Music2 size={28} />}
          title={status === "ALL" ? l("لم ترفع أي تسجيل بعد", "You have not uploaded anything yet") : l("لا توجد طلبات بهذه الحالة", "No requests with this status")}
          description={l("شارك تسجيلاً صوتياً ويمرّره فريق التحرير للمراجعة ليصبح جزءاً من المكتبة.", "Share a vocal recording and send it through editorial review to become part of the library.")}
          action={<Link to={to("/upload")} className="btn-primary">{l("ارفع تسجيلك الأول", "Upload your first recording")}</Link>}
        />
      ) : (
        <div className="space-y-3">
          {items.map((it: any) => (
            <motion.article key={it.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="panel flex flex-wrap items-start gap-4 p-4 sm:p-5">
              <div className={cn("grid h-14 w-14 shrink-0 place-items-center rounded-2xl", it.status === "APPROVED" ? "bg-success/12 text-success" : it.status === "REJECTED" ? "bg-danger/12 text-danger" : "bg-gold/15 text-gold")}>
                {it.status === "APPROVED" ? <CheckCircle2 size={26} /> : it.status === "REJECTED" ? <XCircle size={26} /> : <Clock size={26} />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-lg font-bold">{it.title}</h3>
                  <StatusBadge status={it.status} />
                  {it.status === "PENDING" && <Badge tone="muted">{it.analysis_status === "READY" ? l("جاهز للمراجعة", "Ready for review") : it.analysis_status === "FAILED" ? l("تعذر التحليل", "Analysis failed") : l("قيد التحليل", "Analysing")}</Badge>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span>{l("التصنيف", "Genre")}: {genreName(it.genre_id)}</span>
                  <span>{l("أُرسل", "Submitted")}: {formatDateTime(it.created_at, locale)} ({timeAgo(it.created_at, locale)})</span>
                  {it.original_filename && <span className="inline-flex items-center gap-1"><FileText size={12} /> {it.original_filename} • {formatBytes(it.file_size, locale)}</span>}
                </div>
                {it.status === "REJECTED" && it.rejection_reason && (
                  <div className="mt-2.5 rounded-2xl border border-danger/30 bg-danger/[0.07] px-3.5 py-2.5 text-sm leading-7 text-ink/85">
                    <span className="font-bold text-danger">{l("سبب الرفض", "Rejection reason")}: </span>
                    {it.rejection_reason}
                  </div>
                )}
                {it.status === "APPROVED" && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-2xl border border-success/25 bg-success/[0.06] px-3.5 py-2.5 text-xs leading-6 text-ink/80">
                    <span>{l("اعتُمد طلبك وأُنشئ التسجيل. قد تستغرق المعالجة والتوقيع لحظات قبل ظهوره للعامة.", "Your request was approved and the recording was created. Processing and signing may take a few moments before it appears publicly.")}</span>
                    {it.track_id && <Link to={to(`/tracks/${it.track_id}`)} className="btn-secondary btn-sm">{l("فتح صفحة التسجيل", "Open recording page")}</Link>}
                  </div>
                )}
                {it.status === "PENDING" && it.analysis_status === "FAILED" && (
                  <p className="mt-2 text-xs text-warn">{l("تعذر تحليل الملف تلقائياً؛ سيراجعه الفريق يدوياً أو يرفضه مع التوضيح.", "Automated analysis failed; staff will review it manually or reject it with an explanation.")}</p>
                )}
              </div>
            </motion.article>
          ))}
        </div>
      )}
    </div>
  );
}
