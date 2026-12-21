import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  BookOpen,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Compass,
  ExternalLink,
  FileCheck2,
  FileQuestion,
  FileSearch,
  FileUp,
  Fingerprint,
  Info,
  KeyRound,
  Mail,
  MessageSquarePlus,
  PencilLine,
  RefreshCw,
  SearchX,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useStaffAuth, useToast } from "../context/AppContexts";
import { errText, get, patch, post, uploadWithProgress, type Track } from "../lib/api";
import { countPhrase, formatBytes, formatDateTime, formatDuration, num, timeAgo } from "../lib/format";
import { Badge, Button, EmptyState, Field, InfoRow, PageLoader, StatusBadge, cn } from "../components/ui";

// ===========================================================================
// Verification page
// ===========================================================================
export function VerifyPage() {
  const { t, l, locale, to } = useI18n();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const [config, setConfig] = useState<any | null>(null);
  const [pubKey, setPubKey] = useState<any | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    get("/api/config").then(setConfig).catch(() => undefined);
    get("/api/verify/public-key").then(setPubKey).catch(() => undefined);
  }, []);

  const maxMb = Number(config?.verify_max_mb) || 500;
  const pick = (f: File | null) => {
    setError(null);
    setResult(null);
    if (!f) {
      setFile(null);
      return;
    }
    if (f.size > maxMb * 1024 * 1024) {
      setFile(null);
      setError(l(`حجم الملف ${formatBytes(f.size, locale)} يتجاوز الحد الأقصى ${num(maxMb, locale)} م.ب.`, `File size ${formatBytes(f.size, locale)} exceeds the ${maxMb} MB limit.`));
      return;
    }
    if (f.size === 0) {
      setFile(null);
      setError(l("الملف فارغ.", "The file is empty."));
      return;
    }
    setFile(f);
  };
  const verify = async () => {
    if (!file) return;
    setBusy(true);
    setProgress(0);
    setError(null);
    setResult(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const d = await uploadWithProgress("/api/verify", form, (p) => setProgress(p));
      setResult(d);
      window.scrollTo({ top: 120, behavior: "smooth" });
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    setFile(null);
    setResult(null);
    setError(null);
    setProgress(0);
    if (inputRef.current) inputRef.current.value = "";
  };

  const verdictMeta = result
    ? result.verdict === "authentic"
      ? { tone: "success", icon: <ShieldCheck size={34} />, title: l("ملف أصلي من تحبير", "Authentic Tahbeer file"), bg: "from-success/20 via-success/5 to-transparent border-success/40 text-success" }
      : result.verdict === "tampered"
      ? { tone: "danger", icon: <ShieldAlert size={34} />, title: l("ملف مُعدَّل أو منزوع الإثبات", "Tampered or stripped file"), bg: "from-danger/20 via-danger/5 to-transparent border-danger/40 text-danger" }
      : { tone: "muted", icon: <FileQuestion size={34} />, title: l("ليس ملفاً أصلياً من تحبير", "Not a Tahbeer file"), bg: "from-warn/20 via-warn/5 to-transparent border-warn/40 text-warn" }
    : null;
  const embedded = result?.embedded;
  const reg = result?.registry;

  return (
    <div className="container-page py-8">
      <div className="relative mb-7 overflow-hidden rounded-[2rem] border border-line/70 bg-surface/80 p-6 shadow-soft sm:p-9">
        <div className="pattern-arch pointer-events-none absolute inset-0 opacity-70" />
        <div className="relative max-w-3xl">
          <div className="kicker"><ShieldCheck size={14} /> {l("التحقق من الأصالة", "Authenticity verification")}</div>
          <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">{l("هل هذا الملف من تحبير حقاً؟", "Does this file really come from Tahbeer?")}</h1>
          <p className="mt-3 text-sm leading-8 text-muted sm:text-[15px]">
            {l("ارفع أي ملف صوتي لفحص غلاف الإثبات الموقَّع وبصمة المحتوى والبصمة الصوتية مقابل سجل تحبير غير القابل للتعديل. القرار يُبنى على التوقيع والسجل فقط — وسم حقوق «Tahbeer» لا يُستخدم أبداً للحكم.", "Upload any audio file to check its signed provenance envelope, content fingerprint and acoustic fingerprint against Tahbeer’s immutable registry. The verdict comes from the signature and registry only — a “Tahbeer” copyright tag is never used to classify provenance.")}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {/* Uploader */}
          <section className="panel p-5 sm:p-6">
            <div
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files?.[0] || null); }}
              className={cn("flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed p-8 text-center transition", dragging ? "border-gold bg-gold/[0.06]" : file ? "border-brand/50 bg-brand/[0.04]" : "border-line bg-bg/40 hover:border-gold/50")}
            >
              <div className="grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-brand to-brand2 text-white dark:text-[#041817]"><FileUp size={28} /></div>
              {file ? (
                <>
                  <div className="text-lg font-bold">{file.name}</div>
                  <div className="text-xs text-muted">{formatBytes(file.size, locale)} • {l("جاهز للفحص", "Ready to verify")}</div>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={() => inputRef.current?.click()}><RefreshCw size={14} /> {l("استبدال الملف", "Replace file")}</button>
                    <button type="button" className="btn-ghost btn-sm text-danger" onClick={reset}><X size={14} /> {l("إزالة", "Remove")}</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-lg font-bold">{l("اسحب ملفاً صوتياً هنا أو اختره", "Drop an audio file here or choose one")}</div>
                  <p className="max-w-md text-xs leading-6 text-muted">{l(`MP3، M4A، FLAC، WAV، OGG، AAC، MP4 — حتى ${num(maxMb, locale)} م.ب. يُفحص الملف مؤقتاً ولا يُحفظ في المكتبة.`, `MP3, M4A, FLAC, WAV, OGG, AAC, MP4 — up to ${maxMb} MB. The file is checked temporarily and is not added to the library.`)}</p>
                  <button type="button" className="btn-primary" onClick={() => inputRef.current?.click()}><Upload size={17} /> {l("اختيار ملف للفحص", "Choose file to verify")}</button>
                </>
              )}
              <input ref={inputRef} type="file" accept=".mp3,.m4a,.flac,.wav,.ogg,.aac,.mp4,audio/*,video/mp4" className="hidden" onChange={(e) => pick(e.target.files?.[0] || null)} />
            </div>
            {error && <p className="mt-3 flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm leading-7 text-danger"><AlertCircle size={17} className="mt-1 shrink-0" /> {error}</p>}
            {file && (
              <div className="mt-4">
                {busy && (
                  <div className="mb-3">
                    <div className="mb-1.5 flex justify-between text-xs font-semibold"><span>{l("جارٍ رفع الملف وفحص البصمات…", "Uploading and checking fingerprints…")}</span><span>{num(progress, locale)}%</span></div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-gold transition-[width]" style={{ width: `${progress}%` }} /></div>
                  </div>
                )}
                <Button onClick={verify} loading={busy} className="h-12 w-full" icon={<ShieldCheck size={18} />}>{busy ? l("جارٍ الفحص…", "Verifying…") : l("فحص الملف الآن", "Verify file now")}</Button>
              </div>
            )}
          </section>

          {/* Result */}
          <AnimatePresence>
            {result && verdictMeta && (
              <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
                <div className={cn("relative overflow-hidden rounded-[2rem] border bg-gradient-to-br p-6 shadow-soft sm:p-7", verdictMeta.bg)}>
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                    <div className={cn("grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-surface shadow-soft", verdictMeta.tone === "success" ? "text-success" : verdictMeta.tone === "danger" ? "text-danger" : "text-warn")}>{verdictMeta.icon}</div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold uppercase tracking-wider opacity-80">{l("نتيجة الفحص", "Verification verdict")}</div>
                      <h2 className="mt-1 font-display text-2xl font-bold text-ink sm:text-3xl">{verdictMeta.title}</h2>
                      <p className="mt-2 text-sm leading-8 text-ink/85">{locale === "ar" ? result.reason_ar : result.reason_en}</p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-current/30 bg-surface/70 px-3 py-1 font-mono text-[11px] font-bold ltr">{result.verdict} / {result.reason}</span>
                        <span className="rounded-full bg-surface/70 px-3 py-1 text-[11px] text-muted">{l("فُحص", "Checked")}: {formatDateTime(result.checked_at, locale)}</span>
                        {result.track && (
                          <Link to={to(`/tracks/${result.track.slug || result.track.id}`)} className="btn-secondary btn-sm"><ExternalLink size={14} /> {l("صفحة التسجيل", "Recording page")}: {result.track.title}</Link>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid gap-5 md:grid-cols-2">
                  <div className="panel p-5">
                    <h3 className="flex items-center gap-2 font-display text-lg font-bold"><KeyRound size={18} className="text-gold" /> {l("غلاف الإثبات", "Provenance envelope")}</h3>
                    {result.envelope ? (
                      <div className="mt-2">
                        <InfoRow label={l("الصيغة", "Magic")} mono>{result.envelope.magic}</InfoRow>
                        {staff && <InfoRow label={l("إصدار الغلاف", "Envelope version")}>{num(result.envelope.envelope_version || 0, locale)}</InfoRow>}
                        <InfoRow label={l("معرّف المفتاح", "Key ID")} mono>{result.envelope.key_id}</InfoRow>
                        <InfoRow label={l("الخوارزمية", "Algorithm")}>{result.envelope.algorithm}</InfoRow>
                        <InfoRow label={l("معرّف التسجيل", "Track ID")} mono>{result.envelope.track_id || "—"}</InfoRow>
                        {staff && <InfoRow label={l("الإصدار الموقّع", "Signed version")}>{num(result.envelope.track_version || 0, locale)}</InfoRow>}
                        <InfoRow label={l("ملخص البيانات الموقّعة", "Signed payload digest")} mono>{result.envelope.payload_digest}</InfoRow>
                        <InfoRow label={l("التوقيع", "Signature")} mono>{result.envelope.signature}</InfoRow>
                        <InfoRow label={l("بصمة المحتوى في الغلاف", "Envelope content fingerprint")} mono>{result.envelope.content_fingerprint}</InfoRow>
                      </div>
                    ) : (
                      <p className="mt-3 rounded-2xl bg-surface2 p-4 text-sm leading-7 text-muted">{l("لا يحتوي الملف على غلاف إثبات تحبير في بيانات الحاوية الخاصة ولا في سجل الإثبات الختامي.", "The file contains no Tahbeer provenance envelope in private container metadata or in the trailing provenance record.")}</p>
                    )}
                  </div>

                  <div className="panel p-5">
                    <h3 className="flex items-center gap-2 font-display text-lg font-bold"><Fingerprint size={18} className="text-gold" /> {l("السجل والبصمات", "Registry & fingerprints")}</h3>
                    <div className="mt-2">
                      <InfoRow label={l("مطابقة سجل الإثبات", "Registry match")}>
                        {reg?.matched ? <Badge tone="success"><CheckCircle2 size={12} /> {l("مطابق ومسجل", "Matched & registered")}</Badge> : <Badge tone="danger"><XCircle size={12} /> {l("غير مطابق", "Not matched")}</Badge>}
                      </InfoRow>
                      {reg?.track_id && <InfoRow label={l("التسجيل في السجل", "Registered track")} mono>{reg.track_id}{staff ? ` • v${num(reg.track_version || 0, locale)}` : ""}</InfoRow>}
                      <InfoRow label={l("مطابقة بصمة المحتوى", "Content fingerprint match")}>{reg?.content_match ? l("نعم", "Yes") : l("لا", "No")}</InfoRow>
                      <InfoRow label={l("مطابقة البصمة الصوتية", "Acoustic fingerprint match")}>{reg?.acoustic_match ? l("نعم", "Yes") : l("لا", "No")}</InfoRow>
                      <InfoRow label={l("بصمة المحتوى المحسوبة", "Computed content fingerprint")} mono>{reg?.content_fingerprint}</InfoRow>
                      <InfoRow label={l("البصمة الصوتية المحسوبة", "Computed acoustic fingerprint")} mono>{reg?.acoustic_fingerprint ? String(reg.acoustic_fingerprint).slice(0, 96) + (String(reg.acoustic_fingerprint).length > 96 ? "…" : "") : "—"}</InfoRow>
                      <InfoRow label={l("نوع الملف والمدة", "Format & duration")}>{result.probe?.format} • {formatDuration(result.probe?.duration_sec || 0, locale)} • {formatBytes(result.size, locale)}</InfoRow>
                    </div>
                    <p className="mt-3 rounded-2xl bg-surface2/70 p-3 text-[11px] leading-6 text-muted">{l("بصمة المحتوى هي SHA-256 لحمولة الصوت المفكوكة (16 kHz أحادي)؛ لا تتأثر بالوسوم أو حقوق النشر أو بيانات التنزيل الخاصة.", "The content fingerprint is SHA-256 of the decoded audio payload (16 kHz mono); it is unaffected by tags, copyright or private download metadata.")}</p>
                  </div>
                </div>

                {/* Embedded tags */}
                <div className="panel p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 font-display text-lg font-bold"><FileSearch size={18} className="text-gold" /> {l("الحقول المفكوكة من وسوم الملف", "Fields decoded from embedded tags")}</h3>
                    {staff && result.verdict === "authentic" && <Badge tone="success">{l("الإصدار", "Version")} {num(embedded?.track_number || 0, locale)}</Badge>}
                  </div>
                  <p className="mt-1 text-xs leading-6 text-muted">{l("تُقرأ من مواضع الوسوم القياسية في الحاوية وتُقارن بالحمولة الموقّعة. الحقول الفارغة تعني عدم وجود وسم مطابق.", "Read from standard container tag locations and compared with the signed payload. Missing values mean no matching tag is present.")}</p>
                  {embedded && (embedded.title || embedded.performers?.length || embedded.genre || embedded.content_fingerprint) ? (
                    <div className="mt-3 grid gap-x-6 md:grid-cols-2">
                      <div>
                        <InfoRow label={l("العنوان", "Title")}>{embedded.title || "—"}</InfoRow>
                        <InfoRow label={l("المؤدون", "Performers")}>{(embedded.performers || []).join("، ") || "—"}</InfoRow>
                        <InfoRow label={l("مكان التسجيل", "Place")}>{embedded.place || "—"}</InfoRow>
                        <InfoRow label={l("فئة المكان", "Location category")}>{embedded.location_category || "—"}</InfoRow>
                        <InfoRow label={l("المقامات", "Maqamat")}>{(embedded.maqamat || []).join("، ") || "—"}</InfoRow>
                        <InfoRow label={l("كاتب الكلمات", "Lyricist")}>{(embedded.lyricists || []).join("، ") || "—"}</InfoRow>
                        <InfoRow label={l("العنوان الفرعي / المرجع", "Subtitle / reference")}>{embedded.subtitle || "—"}</InfoRow>
                        <InfoRow label={l("الرواية / المرجع", "Riwaya / conductor")}>{embedded.riwaya_conductor || "—"}</InfoRow>
                        <InfoRow label={l("التصنيف الأخص", "Genre")}>{embedded.genre || "—"}</InfoRow>
                      </div>
                      <div>
                        <InfoRow label={l("تاريخ التسجيل", "Recording date")}>{embedded.recording_date || "—"}</InfoRow>
                        {staff && <InfoRow label={l("رقم المسار = الإصدار الموقّع", "Track number = signed version")}>{num(embedded.track_number || 0, locale)}</InfoRow>}
                        <InfoRow label={l("رقم القرص / المجموعة", "Disc number / compilation")}>{num(embedded.disc_number || 1, locale)} / {embedded.compilation ? l("نعم", "Yes") : l("لا", "No")}</InfoRow>
                        <InfoRow label={l("الناشر (نسخ التنزيل فقط)", "Publisher (download copies only)")}>{embedded.publisher || "—"}</InfoRow>
                        <InfoRow label={l("التقييم الخاص (نسخ التنزيل فقط)", "Private rating (download copies only)")}>{embedded.private_rating ? `${num(embedded.private_rating, locale)} / 5` : "—"}</InfoRow>
                        <InfoRow label={l("الملاحظة الخاصة (نسخ التنزيل فقط)", "Private comment (download copies only)")}>{embedded.private_comment || "—"}</InfoRow>
                        <InfoRow label={l("معرّف التسجيل", "Track identity")} mono>{embedded.track_id || "—"}</InfoRow>
                        <InfoRow label={l("كلمات متزامنة", "Synchronized lyrics")}>{embedded.synced_lyrics_count ? countPhrase(embedded.synced_lyrics_count, locale, "segment") : l("لا يوجد", "None")}</InfoRow>
                        <InfoRow label={l("حقوق النشر (لا تُستخدم للحكم)", "Copyright (never used for verdict)")}>{embedded.copyright || "—"}</InfoRow>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 rounded-2xl bg-surface2 p-4 text-sm text-muted">{l("لا توجد وسوم مضمّنة مطابقة في الملف.", "No matching embedded tags were found in the file.")}</p>
                  )}
                </div>
              </motion.section>
            )}
          </AnimatePresence>
        </div>

        {/* Side info */}
        <aside className="space-y-5">
          <section className="panel p-5">
            <h3 className="flex items-center gap-2 font-display text-lg font-bold"><ShieldCheck size={18} className="text-gold" /> {l("كيف نقرر النتيجة؟", "How we decide")}</h3>
            <ul className="mt-3 space-y-3 text-xs leading-6 text-muted">
              <li className="flex gap-2.5"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-success" /><span><strong className="text-ink">أصلي:</strong> {l("غلاف إثبات صالح التوقيع بالمفتاح العام المنشور، الحقول الموقّعة سليمة، وبصمة المحتوى تطابق السجل.", "The envelope signature validates with the published public key, signed fields are intact, and the content fingerprint matches the registry.")}</span></li>
              <li className="flex gap-2.5"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-danger" /><span><strong className="text-ink">مُعدَّل:</strong> {l("غلاف موجود لكنه غير صالح، أو حقل موقّع تغيّر، أو الصوت تغيّر، أو الغلاف أزيل من ملف بصمته تطابق سجلاتنا.", "An envelope exists but is invalid, a signed field or the audio changed, or the envelope was stripped from a file whose fingerprint still matches our registry.")}</span></li>
              <li className="flex gap-2.5"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warn" /><span><strong className="text-ink">ليس من تحبير:</strong> {l("لا غلاف ولا تطابق في البصمات مع أي نسخة مسجلة.", "No envelope and no fingerprint match with any registered master.")}</span></li>
              <li className="flex gap-2.5"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold" /><span>{l("حتى لو أزيلت جميع الوسوم من ملف أصلي، تبقى بصمة المحتوى تطابق السجل وتُكشف إزالة الإثبات.", "Even if every tag is stripped from an original file, its content fingerprint still matches the registry and the stripped provenance is detected.")}</span></li>
            </ul>
          </section>
          <section className="panel p-5">
            <h3 className="flex items-center gap-2 font-display text-lg font-bold"><Fingerprint size={18} className="text-gold" /> {l("المفتاح العام المنشور", "Published public key")}</h3>
            {pubKey ? (
              <div className="mt-2">
                <InfoRow label={l("الخوارزمية", "Algorithm")}>{pubKey.algorithm}</InfoRow>
                <InfoRow label={l("معرّف المفتاح", "Key ID")} mono>{pubKey.key_id}</InfoRow>
                <InfoRow label={l("البصمة", "Fingerprint")} mono>{pubKey.fingerprint}</InfoRow>
                <InfoRow label={l("المفتاح (Base64)", "Public key (Base64)")} mono>{pubKey.public_key_base64}</InfoRow>
                <InfoRow label={l("صيغة الغلاف", "Envelope format")} mono>{pubKey.envelope_magic}{staff ? ` / v${pubKey.envelope_version}` : ""}</InfoRow>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a href="/api/verify/public-key" target="_blank" rel="noreferrer" className="btn-secondary btn-sm"><ExternalLink size={14} /> JSON</a>
                </div>
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted">{t("loading")}</p>
            )}
            <p className="mt-3 text-[11px] leading-6 text-muted">{l("المفتاح الخاص يبقى على الخادم ولا يغادر المنصة. التحقق يستخدم المفتاح العام فقط، فلا يمكن لأي طرف تزوير ملف باسم تحبير.", "The private signing key never leaves the server. Verification uses only the public key, so no third party can forge a file as Tahbeer.")}</p>
          </section>
          <section className="panel border-gold/30 bg-gold/[0.04] p-5">
            <h3 className="flex items-center gap-2 font-display text-lg font-bold"><Info size={18} className="text-gold" /> {l("نسخ التنزيل الخاصة", "Private download copies")}</h3>
            <p className="mt-2 text-xs leading-6 text-muted">{l("عندما تنزّل تسجيلاً من حسابك، تُضاف بريدك وتقييمك وملاحظتك الخاصة (إن وُجدت) إلى نسختك فقط وتُوقَّع من جديد، بينما تبقى بصمة المحتوى كما هي. لذلك تبقى نسختك قابلة للتحقق.", "When you download a recording from your account, your email and your private rating/note (if any) are added only to your copy and re-signed, while the content fingerprint stays identical. Your copy therefore remains verifiable.")}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

// ===========================================================================
// Feedback page
// ===========================================================================
const FB_STATUS: Record<string, [string, string]> = {
  NEW: ["جديد", "New"], IN_REVIEW: ["قيد الدراسة", "In review"], RESOLVED: ["تم الحل", "Resolved"], CLOSED: ["مغلق", "Closed"],
};

export function FeedbackPage() {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const [kind, setKind] = useState<"issue" | "suggestion">("suggestion");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [lastToken, setLastToken] = useState<any | null>(null);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      if (user) {
        const d = await get("/api/feedback/mine");
        setHistory(d.items || []);
      } else {
        let saved: { id: string; token: string }[] = [];
        try {
          saved = JSON.parse(localStorage.getItem("tb-my-feedback") || "[]");
        } catch {
          saved = [];
        }
        const results = await Promise.allSettled(saved.slice(0, 20).map((s) => get(`/api/feedback/${s.id}?token=${encodeURIComponent(s.token)}`)));
        const items: any[] = [];
        const stillValid: { id: string; token: string }[] = [];
        results.forEach((r, i) => {
          if (r.status === "fulfilled" && r.value?.feedback) {
            items.push(r.value.feedback);
            stillValid.push(saved[i]);
          }
        });
        try {
          localStorage.setItem("tb-my-feedback", JSON.stringify(stillValid));
        } catch { /* ignore */ }
        setHistory(items);
      }
    } catch {
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }, [user]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 3) return setError(l("العنوان يجب أن يكون 3 أحرف على الأقل.", "Title must be at least 3 characters."));
    if (content.trim().length < 10) return setError(l("اكتب تفاصيل أكثر (10 أحرف على الأقل).", "Please add more detail (at least 10 characters)."));
    setBusy(true);
    try {
      const body: any = { kind, title: title.trim(), content: content.trim() };
      if (!user) {
        body.contact_email = email.trim() || undefined;
        body.contact_phone = phone.trim() || undefined;
      }
      const d = await post("/api/feedback", body);
      if (d.access_token) {
        try {
          const saved = JSON.parse(localStorage.getItem("tb-my-feedback") || "[]");
          saved.unshift({ id: d.id, token: d.access_token });
          localStorage.setItem("tb-my-feedback", JSON.stringify(saved.slice(0, 30)));
        } catch { /* ignore */ }
      }
      setLastToken(d);
      setTitle("");
      setContent("");
      toast(l("شكراً لك! وصلتنا ملاحظتك وسيراجعها الفريق.", "Thank you! Your feedback reached our team."), "success");
      loadHistory();
    } catch (err) {
      setError(errText(err, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page py-8">
      <div className="mb-6 max-w-3xl">
        <div className="kicker"><MessageSquarePlus size={14} /> {l("نسمعك", "We are listening")}</div>
        <h1 className="mt-1 font-display text-3xl font-bold sm:text-4xl">{t("feedback")}</h1>
        <p className="mt-2 text-sm leading-7 text-muted">{l("أبلغ عن مشكلة تقنية أو اقترح تحسيناً. يستطيع الزوار الإرسال مع بيانات تواصل اختيارية لاستلام الرد، بينما يتلقى المسجّلون الردود في إشعاراتهم.", "Report an issue or suggest an improvement. Visitors may include optional contact details to receive a reply; signed-in users receive responses in their notifications.")}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="panel p-5 sm:p-6">
          <h2 className="font-display text-xl font-bold">{l("إرسال ملاحظة جديدة", "Send new feedback")}</h2>
          <form onSubmit={submit} className="mt-4 space-y-4">
            {error && <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertCircle size={15} className="mt-1 shrink-0" /> {error}</p>}
            <div>
              <div className="label">{l("النوع", "Type")}</div>
              <div className="grid grid-cols-2 gap-2">
                {(["suggestion", "issue"] as const).map((k) => (
                  <button key={k} type="button" onClick={() => setKind(k)} className={cn("flex items-center justify-center gap-2 rounded-2xl border px-3 py-3 text-sm font-semibold transition", kind === k ? "border-brand/60 bg-brand/10 text-brand" : "border-line bg-bg/40 text-muted hover:bg-surface2")} aria-pressed={kind === k}>
                    {k === "suggestion" ? <Sparkles size={16} /> : <AlertTriangle size={16} />}
                    {k === "suggestion" ? l("اقتراح أو فكرة", "Suggestion or idea") : l("مشكلة أو خلل", "Issue or bug")}
                  </button>
                ))}
              </div>
            </div>
            <Field label={l("العنوان", "Title")} required>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={l("ملخص قصير لملاحظتك", "A short summary of your feedback")} />
            </Field>
            <Field label={l("التفاصيل", "Details")} required>
              <textarea className="input min-h-[140px]" value={content} onChange={(e) => setContent(e.target.value)} maxLength={4000} placeholder={l("اشرح الملاحظة أو خطوات تكرار المشكلة بوضوح…", "Describe your suggestion or how to reproduce the issue…")} />
            </Field>
            {!user && (
              <>
                <div className="rounded-2xl bg-surface2/70 p-3.5 text-xs leading-6 text-muted">{l("يمكنك إضافة بريدك أو رقم جوالك ليتواصل معك الفريق بالرد. تبقى بيانات تواصلك خاصة بك وبالفريق فقط.", "You may add your email or phone so the team can send you the response. Your contact details remain visible only to you and staff.")}</div>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <Field label={l("البريد الإلكتروني (اختياري)", "Email (optional)")}>
                    <input type="email" className="input ltr" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
                  </Field>
                  <Field label={l("رقم الجوال (اختياري)", "Phone (optional)")}>
                    <input type="tel" className="input ltr" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+9665…" />
                  </Field>
                </div>
              </>
            )}
            {user && <p className="text-xs text-muted">{l("سيصلك رد الفريق في إشعاراتك داخل المنصة.", "The team’s response will arrive in your in-app notifications.")}</p>}
            <Button type="submit" loading={busy} className="h-12 w-full" icon={<Send size={16} />}>{l("إرسال الملاحظة", "Send feedback")}</Button>
            {lastToken?.access_token && !user && (
              <div className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3.5 text-xs leading-6">
                <div className="font-bold text-gold">{l("رمز متابعة ملاحظتك", "Your feedback tracking token")}</div>
                <p className="mt-1 text-muted">{l("احفظ رمز المتابعة هذا للاطلاع على حالة ملاحظتك ورد الفريق من هذه الصفحة على نفس المتصفح.", "Keep this token to check your feedback status and the team’s response from this page in this browser.")}</p>
                <div className="mt-1.5 break-all rounded-xl bg-surface px-3 py-2 font-mono text-[11px] ltr">{lastToken.access_token}</div>
              </div>
            )}
          </form>
        </section>

        <section>
          <h2 className="mb-3 font-display text-xl font-bold">{l("ملاحظاتك السابقة", "Your previous feedback")}</h2>
          {loadingHistory ? (
            <div className="flex justify-center py-8"><span className="h-6 w-6 animate-spin rounded-full border-2 border-brand border-t-transparent" /></div>
          ) : !history.length ? (
            <EmptyState icon={<MessageSquarePlus size={24} />} title={l("لا توجد ملاحظات بعد", "No feedback yet")} description={l("ستظهر هنا الملاحظات التي ترسلها وردود الفريق عليها.", "Feedback you send and the team’s responses will appear here.")} />
          ) : (
            <div className="space-y-3">
              {history.map((f) => (
                <article key={f.id} className="panel p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={cn("grid h-8 w-8 place-items-center rounded-xl", f.kind === "issue" ? "bg-danger/12 text-danger" : "bg-gold/15 text-gold")}>{f.kind === "issue" ? <AlertTriangle size={15} /> : <Sparkles size={15} />}</span>
                      <div>
                        <div className="text-sm font-bold">{f.title}</div>
                        <div className="text-[11px] text-muted">{formatDateTime(f.created_at, locale)}</div>
                      </div>
                    </div>
                    <Badge tone={f.status === "RESOLVED" ? "success" : f.status === "CLOSED" ? "muted" : f.status === "IN_REVIEW" ? "brand" : "gold"}>{l(...(FB_STATUS[f.status] || [f.status, f.status]))}</Badge>
                  </div>
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-ink/85">{f.content}</p>
                  {f.admin_response ? (
                    <div className="mt-3 rounded-2xl border border-brand/25 bg-brand/[0.06] p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-brand"><CheckCircle2 size={14} /> {l("رد فريق تحبير", "Tahbeer team response")} {f.responded_at && <span className="font-normal text-muted">• {timeAgo(f.responded_at, locale)}</span>}</div>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm leading-7 text-ink/85">{f.admin_response}</p>
                    </div>
                  ) : (
                    <div className="mt-3 text-xs text-muted">{l("لم يصل رد بعد — سنخبرك عند الرد.", "No response yet — we will let you know when there is one.")}</div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ===========================================================================
// Corrections page (submitter history)
// ===========================================================================
const PROP_LABELS: Record<string, [string, string]> = {
  title: ["العنوان", "Title"], genre_id: ["التصنيف", "Genre"], performer_ids: ["المؤدون", "Performers"], place_id: ["مكان التسجيل", "Place"],
  maqamat: ["المقامات", "Maqamat"], lyricists: ["كاتب الكلمات", "Lyricist"], quran_refs: ["السور والآيات", "Quran sets"], riwaya_id: ["الرواية", "Riwaya"],
  hadith_book: ["كتاب الحديث", "Hadith book"], hadith_refs: ["فصول وأرقام الأحاديث", "Hadith sets"], recording_date: ["تاريخ التسجيل", "Recording date"],
  recording_year: ["سنة التسجيل", "Recording year"], custom_tags: ["الوسوم المخصصة", "Custom tags"],
};

function ProposedView({ proposed }: { proposed: Record<string, any> }) {
  const { l } = useI18n();
  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      {Object.entries(proposed || {}).map(([k, v]) => (
        <div key={k} className="rounded-xl bg-surface2/70 px-3 py-2">
          <dt className="text-[11px] font-bold text-gold">{PROP_LABELS[k] ? l(...PROP_LABELS[k]) : k}</dt>
          <dd className="mt-0.5 break-words text-xs leading-6 text-ink/85">{typeof v === "string" || typeof v === "number" ? String(v) : <code className="block whitespace-pre-wrap font-mono text-[11px] ltr" dir="ltr">{JSON.stringify(v)}</code>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CorrectionsPage() {
  const { t, l, locale, to } = useI18n();
  const { user } = useAuth();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (user) {
        const d = await get("/api/corrections/mine");
        setItems(d.items || []);
      } else {
        let saved: { id: string; token: string }[] = [];
        try {
          saved = JSON.parse(localStorage.getItem("tb-my-corrections") || "[]");
        } catch {
          saved = [];
        }
        const results = await Promise.allSettled(saved.slice(0, 20).map((s) => get(`/api/corrections/${s.id}?token=${encodeURIComponent(s.token)}`)));
        const out: any[] = [];
        const stillValid: { id: string; token: string }[] = [];
        results.forEach((r, i) => {
          if (r.status === "fulfilled" && r.value?.correction) {
            out.push(r.value.correction);
            stillValid.push(saved[i]);
          }
        });
        try {
          localStorage.setItem("tb-my-corrections", JSON.stringify(stillValid));
        } catch { /* ignore */ }
        setItems(out);
      }
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [user]);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="container-page py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <div className="kicker"><PencilLine size={14} /> {l("تصحيح البيانات الوصفية", "Metadata corrections")}</div>
          <h1 className="mt-1 font-display text-3xl font-bold sm:text-4xl">{t("corrections")}</h1>
          <p className="mt-2 text-sm leading-7 text-muted">{l("لكل تسجيل بيانات مضمّنة دقيقة، وقد يقع فيها خطأ. افتح صفحة أي تسجيل واضغط «طلب تصحيح» لتقترح الحقول المصححة مع سبب التصحيح والأدلة. يراجع الطلبات فريق التحرير، ولكل طلب سجل تدقيق، وعند الاعتماد يُحدَّث الملف الرئيسي وتوقيعه.", "Every recording carries precise embedded metadata that may occasionally need correction. Open any recording page and choose “Request correction” to propose fields with rationale and evidence. Our editorial team reviews every request, each has its own audit trail, and approval updates and re-signs the master.")}</p>
        </div>
        <Link to={to("/browse")} className="btn-gold"><Compass size={17} /> {l("اختر تسجيلاً لتصحيحه", "Find a recording to correct")}</Link>
      </div>

      {!user && (
        <div className="mb-5 rounded-2xl border border-line bg-surface/70 px-4 py-3 text-xs leading-6 text-muted">
          {l("تظهر هنا طلباتك المرسلة من هذا المتصفح. لإرسال طلب جديد انتقل إلى صفحة التسجيل المطلوب. يمكنك إضافة بريدك أو رقم هاتفك في نموذج الطلب ليتواصل معك الفريق عند البت فيه.", "Requests you submit from this browser appear here. To send a new one, open the recording’s page. Add your email or phone in the request form so staff can contact you with the decision.")}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-12"><span className="h-7 w-7 animate-spin rounded-full border-2 border-brand border-t-transparent" /></div>
      ) : !items.length ? (
        <EmptyState
          icon={<FileCheck2 size={28} />}
          title={user ? l("لا توجد طلبات تصحيح بعد", "No correction requests yet") : l("لا توجد طلبات محفوظة في هذا المتصفح", "No saved requests in this browser")}
          description={l("ابحث عن التسجيل الذي لاحظت خطأ في بياناته، ثم اضغط «طلب تصحيح» في صفحته.", "Find the recording with the metadata issue, then choose “Request correction” on its page.")}
          action={<Link to={to("/browse")} className="btn-primary">{t("browse")}</Link>}
        />
      ) : (
        <div className="space-y-4">
          {items.map((c) => (
            <article key={c.id} className="panel p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={c.status} />
                    <span className="font-mono text-[11px] text-muted ltr">{c.id}</span>
                    <span className="text-xs text-muted">{formatDateTime(c.created_at, locale)}</span>
                  </div>
                  <h2 className="mt-2 font-display text-xl font-bold">
                    {c.track ? <Link to={to(`/tracks/${c.track.slug || c.track.id}`)} className="hover:text-brand">{c.track.title}</Link> : l("تسجيل محذوف", "Deleted recording")}
                  </h2>
                </div>
                {c.evidence_url && (
                  <a href={c.evidence_url} target="_blank" rel="noreferrer" className="btn-secondary btn-sm"><ExternalLink size={14} /> {l("عرض ملف الدليل", "View evidence file")}</a>
                )}
              </div>
              <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                <div>
                  <div className="mb-2 text-xs font-bold text-muted">{l("الحقول المقترحة", "Proposed fields")}</div>
                  <ProposedView proposed={c.proposed || {}} />
                  <div className="mt-4 rounded-2xl bg-surface2/60 p-3.5">
                    <div className="text-xs font-bold text-muted">{l("سبب التصحيح", "Rationale")}</div>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-ink/85">{c.rationale}</p>
                    {c.evidence_text && (
                      <>
                        <div className="mt-3 text-xs font-bold text-muted">{l("نص الأدلة", "Evidence text")}</div>
                        <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-ink/85">{c.evidence_text}</p>
                      </>
                    )}
                  </div>
                </div>
                <div className="space-y-4">
                  {(c.contact_email || c.contact_phone) && (
                    <div className="rounded-2xl border border-line/70 p-3.5 text-xs leading-6">
                      <div className="font-bold text-muted">{l("بيانات التواصل (مرئية لك وللفريق فقط)", "Contact details (visible only to you and staff)")}</div>
                      {c.contact_email && <div className="mt-1 ltr" dir="ltr"><Mail size={12} className="me-1 inline" />{c.contact_email}</div>}
                      {c.contact_phone && <div className="ltr" dir="ltr">{c.contact_phone}</div>}
                    </div>
                  )}
                  {c.review_note && (
                    <div className={cn("rounded-2xl border p-3.5", c.status === "APPROVED" ? "border-success/30 bg-success/[0.07]" : "border-danger/30 bg-danger/[0.06]")}>
                      <div className={cn("flex items-center gap-1.5 text-xs font-bold", c.status === "APPROVED" ? "text-success" : "text-danger")}>
                        {c.status === "APPROVED" ? <CheckCircle2 size={14} /> : <XCircle size={14} />} {c.status === "APPROVED" ? l("ملاحظة الاعتماد", "Approval note") : l("سبب الرفض", "Rejection note")}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-ink/85">{c.review_note}</p>
                      {c.reviewed_at && <div className="mt-1 text-[11px] text-muted">{formatDateTime(c.reviewed_at, locale)}</div>}
                    </div>
                  )}
                  {(c.events || []).length > 0 && (
                    <div>
                      <div className="mb-2 text-xs font-bold text-muted">{l("سجل الطلب", "Request audit trail")}</div>
                      <ol className="relative space-y-2 border-s-2 border-line ps-4">
                        {(c.events || []).map((ev: any, i: number) => (
                          <li key={i} className="relative text-xs">
                            <span className="absolute -start-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-gold" />
                            <div className="font-semibold text-ink/85">{ev.action === "submitted" ? l("أُرسل الطلب", "Submitted") : ev.action === "approved" ? l("اعتُمد وطُبّق التصحيح", "Approved and applied") : ev.action === "rejected" ? l("رُفض الطلب", "Rejected") : ev.action} <span className="font-normal text-muted">• {formatDateTime(ev.created_at, locale)}</span></div>
                            {ev.note && <div className="mt-0.5 leading-6 text-muted">{ev.note}</div>}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// Notifications page
// ===========================================================================
export function NotificationsPage() {
  const { t, l, locale, to } = useI18n();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
  }, [user, authLoading, nav, to, location.pathname, location.search]);

  const load = useCallback(async (p = page) => {
    setLoading(true);
    try {
      const d = await get(`/api/notifications?page=${p}&per_page=20`);
      setData(d);
      window.dispatchEvent(new CustomEvent("tb-notifications-changed"));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [page, toast, locale]);
  useEffect(() => {
    if (user) load(page);
  }, [user, page, load]);

  const openNotification = async (n: any) => {
    if (!n.read) {
      try {
        await patch(`/api/notifications/${n.id}/read`, {});
      } catch { /* ignore */ }
    }
    window.dispatchEvent(new CustomEvent("tb-notifications-changed"));
    if (n.link) {
      const link = n.link.startsWith("/") ? n.link : `/${locale}/${n.link}`;
      nav(link);
    } else {
      load(page);
    }
  };
  const markAll = async () => {
    try {
      await post("/api/notifications/read-all", {});
      toast(l("عُلّمت جميع الإشعارات كمقروءة.", "All notifications marked as read."), "success");
      load(page);
    } catch (e) {
      toast(errText(e, locale), "error");
    }
  };
  const markOne = async (e: React.MouseEvent, n: any) => {
    e.stopPropagation();
    setBusyId(n.id);
    try {
      await patch(`/api/notifications/${n.id}/read`, {});
      load(page);
    } catch (err) {
      toast(errText(err, locale), "error");
    } finally {
      setBusyId(null);
    }
  };
  if (authLoading || !user) return <PageLoader />;
  const items: any[] = data?.items || [];
  const shown = onlyUnread ? items.filter((n) => !n.read) : items;
  return (
    <div className="container-page max-w-4xl py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="kicker"><Bell size={14} /> {l("مركز الإشعارات", "Notification centre")}</div>
          <h1 className="mt-1 font-display text-3xl font-bold sm:text-4xl">{t("notifications")}</h1>
          <p className="mt-2 text-sm leading-7 text-muted">{l("قبول الرفع أو رفضه، قرارات طلبات التصحيح، والردود على الملاحظات — في مكان واحد.", "Upload decisions, metadata correction outcomes and feedback responses — all in one place.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-xs font-semibold">
            <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-brand))]" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> {l("غير المقروءة فقط", "Unread only")}
          </label>
          <Button size="sm" variant="secondary" onClick={markAll} disabled={!data?.unread} icon={<CheckCheck size={15} />}>{l("تعليم الكل كمقروء", "Mark all read")}</Button>
        </div>
      </div>
      {loading && !data ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-24" />)}</div>
      ) : !shown.length ? (
        <EmptyState icon={onlyUnread ? <BellOff size={26} /> : <Bell size={26} />} title={onlyUnread ? l("لا توجد إشعارات غير مقروءة", "No unread notifications") : l("لا توجد إشعارات بعد", "No notifications yet")} description={l("ستصلك هنا إشعارات الموافقة على الرفع أو رفضه، وقرارات طلبات التصحيح، والردود على ملاحظاتك.", "Approval/rejection of uploads, correction decisions and feedback responses will appear here.")} />
      ) : (
        <div className="space-y-2.5">
          {shown.map((n) => (
            <motion.article key={n.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn("panel flex items-start gap-3 p-4 transition", !n.read ? "border-gold/50 bg-gold/[0.04]" : "opacity-85")}>
              <button type="button" onClick={() => openNotification(n)} className="flex min-w-0 flex-1 items-start gap-3 text-start">
                <span className="relative mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-brand/12 text-brand">
                  <Bell size={18} />
                  {!n.read && <span className="absolute -end-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-gold ring-2 ring-surface" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={cn("text-sm", n.read ? "font-semibold" : "font-bold text-ink")}>{locale === "ar" ? n.title_ar : n.title_en}</span>
                    <span className="text-[11px] text-muted">{timeAgo(n.created_at, locale)}</span>
                  </span>
                  <span className="mt-1 block whitespace-pre-wrap text-sm leading-7 text-muted">{locale === "ar" ? n.body_ar : n.body_en}</span>
                  {n.link && <span className="mt-1.5 inline-flex items-center gap-1 text-xs font-bold text-brand">{l("فتح", "Open")} <ChevronLeft size={13} className="rtl:hidden" /><ChevronRight size={13} className="hidden rtl:inline" /></span>}
                </span>
              </button>
              {!n.read && (
                <button type="button" onClick={(e) => markOne(e, n)} disabled={busyId === n.id} className="btn-icon h-8 w-8 shrink-0" title={l("تعليم كمقروء", "Mark as read")} aria-label={l("تعليم كمقروء", "Mark as read")}>
                  {busyId === n.id ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent" /> : <CheckCircle2 size={15} />}
                </button>
              )}
            </motion.article>
          ))}
          {data && data.pages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-4">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button>
              <span className="text-xs text-muted">{num(page, locale)} / {num(data.pages, locale)}</span>
              <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// Localized 404
// ===========================================================================
export function NotFoundPage() {
  const { t, l, locale, to } = useI18n();
  return (
    <div className="container-page flex flex-col items-center justify-center py-20 text-center">
      <div className="relative mb-6">
        <div className="absolute inset-0 rounded-full bg-gold/20 blur-3xl" />
        <div className="relative grid h-24 w-24 place-items-center rounded-[2rem] border border-gold/40 bg-surface text-gold shadow-lift">
          <SearchX size={44} />
        </div>
      </div>
      <div className="font-display text-7xl font-bold text-gold/70">404</div>
      <h1 className="mt-2 font-display text-3xl font-bold">{l("لم نعثر على هذه الصفحة", "We couldn’t find that page")}</h1>
      <p className="mt-3 max-w-md text-sm leading-8 text-muted">{l("قد يكون الرابط قديماً أو مكتوباً بشكل غير صحيح، أو أن الصفحة نُقلت. جرّب البحث في المكتبة أو العودة إلى الصفحة الرئيسية.", "The link may be outdated or mistyped, or the page may have moved. Try searching the library or return to the home page.")}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2.5">
        <Link to={to("/")} className="btn-primary"><Sparkles size={16} /> {t("home")}</Link>
        <Link to={to("/browse")} className="btn-secondary"><Compass size={16} /> {t("browse")}</Link>
        <Link to={to("/mushaf")} className="btn-secondary"><BookOpen size={16} /> {t("mushaf")}</Link>
        <Link to={to("/verify")} className="btn-ghost"><ShieldCheck size={16} /> {t("verify")}</Link>
      </div>
    </div>
  );
}
