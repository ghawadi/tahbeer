import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileAudio,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  ListMusic,
  Loader2,
  Merge,
  Mic2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Scissors,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  Volume2,
  Wand2,
  X,
  XCircle,
} from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useStaffAuth, useToast } from "../../context/AppContexts";
import { del, errText, get, patch, post, put, qs, type LyricSegment, type Track } from "../../lib/api";
import { countPhrase, formatBytes, formatDateTime, formatDuration, num, timeAgo } from "../../lib/format";
import { compactTags, mergeBulkResponses, postInChunks, prettyJson } from "../../lib/staffUtils";
import { Badge, Button, Cover, Drawer, EmptyState, Field, Modal, PageLoader, Spinner, StatusBadge, Tabs, Waveform, cn } from "../../components/ui";
import { PerformersInput, PlaceInput, RecordingDateInput, TagsInput } from "../../components/inputs";
import { HadithRefsEditor, QuranRefsEditor, type HadithRef, type QuranRef } from "./StaffWidgets";
import {
  BulkActionBar,
  ColumnFilterRow,
  SelectAllCheckbox,
  SortableTh,
  StaffResizableTable,
  TableFilterToggle,
  filterActive,
  parseDateFilter,
  useDebouncedValue,
  type ColumnFilterDef,
  type FilterCellDef,
} from "./StaffTable";
import { QuranRefs, formatQuranRefText } from "../../components/QuranRefs";
import { tagLabel } from "../../lib/tagLabels";

// ===========================================================================
// Dashboard
// ===========================================================================
export function StaffDashboard() {
  const { t, l, locale, to } = useI18n();
  const { toast } = useToast();
  const nav = useNavigate();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await get("/api/staff/dashboard"));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [toast, locale]);
  useEffect(() => {
    load();
    const tm = window.setInterval(load, 30000);
    return () => window.clearInterval(tm);
  }, [load]);

  const rebuildSearch = async () => {
    setBusy("search");
    try {
      const d = await post("/api/staff/search/rebuild", {});
      toast(l(`أُعيد بناء فهرس البحث: ${countPhrase(d.indexed, "ar", "recording")}.`, `Search catalog rebuilt: ${countPhrase(d.indexed, "en", "recording")} indexed.`), "success");
      load();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };
  const retagAll = async () => {
    setBusy("retag");
    try {
      const d = await post("/api/staff/tracks/retag-all", {});
      toast(l(`أُضيفت إعادة وسم ${countPhrase(d.tracks, "ar", "recording")} إلى قائمة المهام (رقم ${d.job_id}). لن تتغير الإصدارات.`, `Queued re-tag for ${countPhrase(d.tracks, "en", "recording")} (job ${d.job_id}). Versions will not change.`), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) return <PageLoader />;
  if (!data) return <EmptyState title={t("error_generic")} action={<Button onClick={load}>{t("retry")}</Button>} />;

  const cards = [
    { label: l("مرفوعات بانتظار المراجعة", "Uploads pending review"), value: data.pending_uploads, icon: ClipboardCheck, tone: "text-gold bg-gold/15", to: "/staff/uploads" },
    { label: l("طلبات تصحيح معلّقة", "Pending corrections"), value: data.pending_corrections, icon: FileCheck2, tone: "text-brand bg-brand/12", to: "/staff/corrections" },
    { label: l("مسودات كلمات متزامنة", "Lyrics drafts"), value: data.lyrics_drafts, icon: Mic2, tone: "text-brand bg-brand/12", to: "/staff/lyrics" },
    { label: l("تسجيلات منشورة", "Published recordings"), value: data.tracks.READY, icon: AudioLines, tone: "text-success bg-success/12", to: "/staff/tracks?status=READY" },
    { label: l("مسودات غير منشورة", "Unpublished drafts"), value: data.tracks.DRAFT, icon: FileText, tone: "text-gold bg-gold/15", to: "/staff/tracks?status=DRAFT" },
    { label: l("قيد المعالجة", "Processing"), value: data.tracks.PROCESSING, icon: Loader2, tone: "text-brand bg-brand/12", to: "/staff/tracks?status=PROCESSING" },
    { label: l("تسجيلات فشلت معالجتها", "Failed tracks"), value: data.tracks.FAILED, icon: AlertTriangle, tone: "text-danger bg-danger/12", to: "/staff/tracks?status=FAILED" },
    { label: l("ملاحظات جديدة", "Open feedback"), value: data.feedback_new, icon: ShieldCheck, tone: "text-gold bg-gold/15", to: "/staff/feedback" },
  ];

  return (
    <div className="space-y-6">
      {/* Counters */}
      <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <Link key={c.label} to={to(c.to)} className="panel card-lift flex items-center gap-4 p-4">
            <div className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl", c.tone)}><c.icon size={22} /></div>
            <div className="min-w-0">
              <div className="font-display text-[28px] font-bold leading-none text-ink">{num(c.value ?? 0, locale)}</div>
              <div className="mt-1.5 text-xs font-medium leading-5 text-muted">{c.label}</div>
            </div>
          </Link>
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        {/* Pending uploads */}
        <section className="panel p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold"><ClipboardCheck size={18} className="text-gold" /> {l("أقدم المرفوعات المعلّقة", "Oldest pending uploads")}</h2>
            <Link to={to("/staff/uploads")} className="text-xs font-bold text-brand hover:underline">{t("see_all")}</Link>
          </div>
          {!data.pending_uploads_preview.length ? (
            <p className="rounded-2xl bg-surface2/60 p-4 text-sm text-muted">{l("لا توجد مرفوعات بانتظار المراجعة حالياً.", "No uploads waiting for review.")}</p>
          ) : (
            <ul className="space-y-2">
              {data.pending_uploads_preview.map((u: any) => (
                <li key={u.id}>
                  <Link to={to(`/staff/uploads/${u.id}`)} className="flex items-center gap-3 rounded-2xl border border-line/70 p-3 transition hover:border-gold/50 hover:bg-surface2/60">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gold/15 text-gold"><UploadCloud size={18} /></div>
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-1 text-sm font-bold">{u.title}</div>
                      <div className="line-clamp-1 text-[11px] text-muted">{u.uploader?.name || u.uploader?.email || (u.contact_email ? `${l("ضيف", "Guest")} · ${u.contact_email}` : l("ضيف", "Guest"))} • {timeAgo(u.created_at, locale)} • {u.analysis_status === "READY" ? l("جاهز للمراجعة", "Ready") : u.analysis_status === "FAILED" ? l("فشل التحليل", "Analysis failed") : l("قيد التحليل", "Analysing")}</div>
                    </div>
                    <ArrowLeft size={16} className="text-muted rtl:inline hidden" /><ArrowLeft size={16} className="text-muted rtl:hidden" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Pending corrections */}
        <section className="panel p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold"><FileCheck2 size={18} className="text-gold" /> {l("طلبات تصحيح معلّقة", "Pending corrections")}</h2>
            <Link to={to("/staff/corrections")} className="text-xs font-bold text-brand hover:underline">{t("see_all")}</Link>
          </div>
          {!data.pending_corrections_preview.length ? (
            <p className="rounded-2xl bg-surface2/60 p-4 text-sm text-muted">{l("لا توجد طلبات تصحيح معلّقة.", "No pending correction requests.")}</p>
          ) : (
            <ul className="space-y-2">
              {data.pending_corrections_preview.map((c: any) => (
                <li key={c.id}>
                  <Link to={to(`/staff/corrections?open=${c.id}`)} className="flex items-center gap-3 rounded-2xl border border-line/70 p-3 transition hover:border-gold/50 hover:bg-surface2/60">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/12 text-brand"><FileCheck2 size={18} /></div>
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-1 text-sm font-bold">{c.track_title}</div>
                      <div className="line-clamp-1 text-[11px] text-muted">{c.contact_email || l("مستخدم مسجل", "Registered user")} • {timeAgo(c.created_at, locale)}</div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Quick actions */}
        <section className="panel p-5">
          <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><Sparkles size={18} className="text-gold" /> {l("إجراءات سريعة", "Quick actions")}</h2>
          <div className="space-y-2">
            <Button variant="secondary" className="w-full justify-start" onClick={rebuildSearch} loading={busy === "search"} icon={<RefreshCw size={16} />}>{l("إعادة بناء فهرس البحث", "Rebuild search catalog")}</Button>
            <Button variant="secondary" className="w-full justify-start" onClick={retagAll} loading={busy === "retag"} icon={<ShieldCheck size={16} />}>{l("إعادة وسم جميع الملفات الرئيسية (دون زيادة الإصدار)", "Re-tag all masters (no version bump)")}</Button>
            <Link to={to("/staff/add")} className="btn-secondary w-full justify-start"><Plus size={16} /> {l("إضافة مباشرة أو دفعة ملفات", "Direct-add or batch files")}</Link>
            <Link to={to("/staff/tracks")} className="btn-secondary w-full justify-start"><AudioLines size={16} /> {l("إدارة جميع التسجيلات", "Manage all tracks")}</Link>
          </div>
        </section>
      </div>

      {/* Recent audit */}
      <section className="panel p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold"><Clock size={18} className="text-gold" /> {l("أحدث نشاط في سجل التدقيق", "Recent audit activity")}</h2>
          <Link to={to("/staff/audit")} className="text-xs font-bold text-brand hover:underline">{t("see_all")}</Link>
        </div>
        {!data.recent_audit.length ? (
          <p className="text-sm text-muted">{l("لا يوجد نشاط مسجل بعد.", "No recorded activity yet.")}</p>
        ) : (
          <ul className="divide-y divide-line/60">
            {data.recent_audit.map((a: any) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-xs">
                <span className="rounded-full bg-surface2 px-2 py-0.5 font-bold text-ink/80">{a.actor_label}</span>
                <span className="rounded-full bg-brand/10 px-2 py-0.5 font-mono text-[10px] text-brand">{a.action}</span>
                <span className="min-w-0 flex-1 text-muted">{a.summary}</span>
                <span className="shrink-0 text-[10px] text-muted">{timeAgo(a.created_at, locale)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ===========================================================================
// Uploads queue
// ===========================================================================
export function StaffUploadsQueue() {
  const { t, l, locale, to } = useI18n();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [status, setStatus] = useState("PENDING");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("created_at");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [showFilters, setShowFilters] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const debouncedFilters = useDebouncedValue(filters, 300);
  const debouncedQ = useDebouncedValue(q, 300);

  // Filter criteria (status tab, global search, column filters) — changing any of them clears the selection.
  const filterParams = useMemo(() => {
    const f = debouncedFilters;
    const params: Record<string, any> = {
      status,
      q: debouncedQ.trim(),
      title: (f.title || "").trim(),
      uploader: (f.uploader || "").trim(),
      file: (f.file || "").trim(),
      format: f.format || "",
      file_size: (f.file_size || "").trim(),
      analysis: f.analysis || "",
    };
    const range = parseDateFilter(f.submitted || "");
    if (range?.from) params.submitted_from = range.from.toISOString();
    if (range?.to) params.submitted_to = range.to.toISOString();
    return params;
  }, [status, debouncedQ, debouncedFilters]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await get(`/api/staff/uploads${qs({ ...filterParams, sort, order, page, per_page: 20 })}`);
      setData(d);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [filterParams, page, sort, order, toast, locale]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    setSelected(new Set());
  }, [filterParams]);

  const sortByHeader = (key: string) => {
    if (sort === key) setOrder(order === "asc" ? "desc" : "asc");
    else {
      setSort(key);
      setOrder(key === "title" || key === "uploader" || key === "status" || key === "analysis_status" ? "asc" : "desc");
    }
    setPage(1);
  };

  const bulk = async (action: "cancel" | "reject" | "delete") => {
    const ids = Array.from(selected);
    if (!ids.length) return;
    if (action === "reject" && reason.trim().length < 3) {
      toast(l("اكتب سبب الرفض قبل الرفض الجماعي.", "Enter a rejection reason before bulk rejecting."), "info");
      return;
    }
    if (action === "delete" && !window.confirm(l(`حذف ${countPhrase(ids.length, "ar", "request")} من طلبات الرفع غير المرتبطة بتسجيلات؟`, `Delete ${countPhrase(ids.length, "en", "request")} upload requests not linked to tracks?`))) return;
    setBusy(action);
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/uploads/bulk", ids, { action, reason: reason.trim() }, 100));
      if (action === "delete") {
        toast(l(`حُذف ${countPhrase(d.deleted ?? d.count, "ar", "request")}.${d.skipped?.length ? ` تم تخطي ${num(d.skipped.length, locale)}.` : ""}`, `Deleted ${countPhrase(d.deleted ?? d.count, "en", "request")}.${d.skipped?.length ? ` Skipped ${d.skipped.length}.` : ""}`), "success");
      } else {
        toast(l(`تم ${action === "cancel" ? "إلغاء" : "رفض"} ${countPhrase(d.count, "ar", "request")}.${d.skipped.length ? ` تم تخطي ${num(d.skipped.length, locale)}.` : ""}`, `${action === "cancel" ? "Cancelled" : "Rejected"} ${countPhrase(d.count, "en", "request")}.${d.skipped.length ? ` Skipped ${d.skipped.length}.` : ""}`), "success");
      }
      setReason("");
      setSelected(new Set());
      load();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const items = data?.items || [];
  const counts = data?.counts || {};
  const totalMatching = typeof data?.total === "number" ? data.total : items.length;
  const tabs = [
    { id: "PENDING", label: l("قيد الانتظار", "Pending"), count: counts.PENDING || 0 },
    { id: "APPROVED", label: l("المعتمدة", "Approved"), count: counts.APPROVED || 0 },
    { id: "REJECTED", label: l("المرفوضة", "Rejected"), count: counts.REJECTED || 0 },
    { id: "CANCELLED", label: l("الملغاة", "Cancelled"), count: counts.CANCELLED || 0 },
    { id: "ALL", label: t("all") },
  ];
  const allSelected = items.length > 0 && items.every((i: any) => selected.has(i.id));
  const someSelected = selected.size > 0 && !allSelected;
  const allMatchingSelected = totalMatching > 0 && selected.size >= totalMatching && allSelected;

  const numberHint = l("أمثلة: 3 أو >3 أو >=3 أو <3 أو 1-5", "Examples: 3, >3, >=3, <3, 1-5");
  const dateHint = l("YYYY-MM-DD أو >=YYYY-MM-DD أو <=YYYY-MM-DD أو A..B", "YYYY-MM-DD, >=YYYY-MM-DD, <=YYYY-MM-DD or A..B");
  const uploaderOptions = (data?.uploaders || []) as string[];
  const uploadFilterDefs: Record<string, ColumnFilterDef<any>> = {
    title: { key: "title", type: "text", label: l("تصفية بالعنوان أو المعرّف", "Filter by title or ID"), placeholder: l("العنوان/المعرّف", "Title / ID"), values: (u) => [u.title, u.id] },
    uploader: {
      key: "uploader",
      type: "select",
      label: l("تصفية بمقدّم الطلب", "Filter by uploader"),
      options: [{ value: "", label: l("كل مقدّمي الطلبات", "All uploaders") }, ...uploaderOptions.map((x) => ({ value: x, label: x }))],
      values: (u) => [u.uploader?.name, u.uploader?.email, u.contact_email],
    },
    submitted: { key: "submitted", type: "date", label: l("تصفية بتاريخ الإرسال", "Filter by submitted date"), placeholder: "YYYY-MM-DD", title: dateHint, values: (u) => u.created_at },
    file: { key: "file", type: "text", label: l("تصفية باسم الملف", "Filter by filename"), placeholder: l("اسم الملف", "Filename"), values: (u) => u.original_filename },
    format: {
      key: "format",
      type: "select",
      label: l("تصفية بالصيغة", "Filter by format"),
      options: [
        { value: "", label: l("كل الصيغ", "All formats") },
        ...["mp3", "m4a", "mp4", "flac", "wav", "ogg", "aac"].map((x) => ({ value: x, label: x.toUpperCase() })),
      ],
      values: (u) => (u.real_format || "").toLowerCase(),
    },
    file_size: { key: "file_size", type: "number", label: l("تصفية بحجم الملف بالبايت", "Filter by file size in bytes"), placeholder: l("الحجم ≥ بايت", "Size ≥ bytes"), title: numberHint, values: (u) => u.file_size },
    analysis: {
      key: "analysis",
      type: "select",
      label: l("تصفية بحالة التحليل", "Filter by analysis status"),
      options: [
        { value: "", label: l("كل حالات التحليل", "All analysis") },
        { value: "QUEUED", label: l("قيد الانتظار", "Queued") },
        { value: "READY", label: l("جاهز", "Ready") },
        { value: "FAILED", label: l("فشل", "Failed") },
      ],
      values: (u) => u.analysis_status,
    },
    status: {
      key: "status",
      type: "select",
      label: l("تصفية بحالة الطلب", "Filter by request status"),
      inactiveValue: "ALL",
      options: [
        { value: "ALL", label: l("كل الحالات", "All statuses") },
        { value: "PENDING", label: l("قيد الانتظار", "Pending") },
        { value: "APPROVED", label: l("المعتمدة", "Approved") },
        { value: "REJECTED", label: l("المرفوضة", "Rejected") },
        { value: "CANCELLED", label: l("الملغاة", "Cancelled") },
      ],
      values: (u) => u.status,
    },
  };
  const uploadFilterCells: FilterCellDef[] = [
    uploadFilterDefs.title,
    uploadFilterDefs.uploader,
    uploadFilterDefs.submitted,
    [uploadFilterDefs.file, uploadFilterDefs.format, uploadFilterDefs.file_size],
    uploadFilterDefs.analysis,
    uploadFilterDefs.status,
    null,
  ];
  const uploadFilterValues: Record<string, string> = { ...filters, status };
  const activeFilterCount = Object.values(uploadFilterDefs).filter((def) => filterActive(def, uploadFilterValues[def.key])).length;
  const changeFilter = (key: string, value: string) => {
    if (key === "status") {
      setStatus(value);
      setPage(1);
      return;
    }
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };
  const clearFilters = () => {
    setFilters({});
    if (status !== "ALL") setStatus("ALL");
    setPage(1);
  };
  const selectAllMatching = async () => {
    if (selectingAll) return;
    setSelectingAll(true);
    try {
      const d = await get(`/api/staff/uploads${qs({ ...filterParams, include_ids: 1, page: 1, per_page: 1 })}`);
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
          <h1 className="font-display text-2xl font-bold">{l("مراجعة طلبات الرفع", "Upload review queue")}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-7 text-muted">{l("تصل الملفات إلى حجر خاص، ويحللها النظام تلقائياً (فحص، موجة، نسخ أولي، اقتراحات سور ومقامات). راجع بيانات التسجيل ثم اعتمد النسخة الأولى أو ارفض مع سبب إلزامي.", "Files arrive in private quarantine and are analysed automatically (probe, waveform, draft transcription, surah/maqam suggestions). Review the recording metadata, then approve version 1 or reject with a required reason.")}</p>
        </div>
        {showFilters && (
          <form onSubmit={(e) => { e.preventDefault(); setPage(1); }} className="relative min-w-[220px]">
            <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} className="input h-10 rounded-full ps-9 text-sm" placeholder={l("ابحث بالعنوان أو مقدّم الطلب…", "Search title or uploader…")} />
          </form>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs tabs={tabs} value={status} onChange={(v) => { setStatus(v); setPage(1); setSelected(new Set()); }} />
        <div className="flex flex-wrap items-center gap-2">
          <TableFilterToggle open={showFilters} onToggle={() => setShowFilters((v) => !v)} activeCount={activeFilterCount} onClear={clearFilters} />
          {items.length > 0 && (
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-muted">
              <SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={(checked) => setSelected(checked ? new Set(items.map((i: any) => i.id)) : new Set())} label={l("تحديد الكل في الصفحة", "Select all on page")} /> {l("تحديد الكل في الصفحة", "Select all on page")}
            </label>
          )}
        </div>
      </div>

      <BulkActionBar
        count={selected.size}
        onClear={() => setSelected(new Set())}
        total={totalMatching}
        allMatching={allMatchingSelected}
        onSelectAll={selectAllMatching}
        selectingAll={selectingAll}
      >
        <input value={reason} onChange={(e) => setReason(e.target.value)} className="input h-9 min-w-[220px] flex-1 rounded-full py-1.5 text-xs" placeholder={l("سبب الرفض (مطلوب للرفض الجماعي)", "Rejection reason (required for bulk reject)")} maxLength={1000} />
        <Button size="sm" variant="secondary" onClick={() => bulk("cancel")} loading={busy === "cancel"} icon={<XCircle size={14} />}>{l("إلغاء الطلبات المعلّقة", "Cancel pending requests")}</Button>
        <Button size="sm" variant="danger" onClick={() => bulk("reject")} loading={busy === "reject"} icon={<X size={14} />}>{l("رفض مع السبب", "Reject with reason")}</Button>
        {staff?.role === "ADMIN" && <Button size="sm" variant="danger" onClick={() => bulk("delete")} loading={busy === "delete"} icon={<Trash2 size={14} />}>{l("حذف الطلبات المحددة", "Delete selected requests")}</Button>}
      </BulkActionBar>

      {loading && !data ? (
        <PageLoader />
      ) : !items.length && activeFilterCount === 0 && !q.trim() ? (
        <EmptyState icon={<ClipboardCheck size={28} />} title={l("لا توجد طلبات في هذه الحالة", "No requests with this status")} description={l("ستظهر هنا طلبات الرفع الجديدة فور وصولها.", "New upload requests appear here as soon as they arrive.")} />
      ) : (
        <div className="panel overflow-x-auto">
          <StaffResizableTable tableId="staff-uploads" minWidth={960} className="table-base">
            <thead>
              <tr>
                <th className="w-8">
                  <SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={(checked) => setSelected(checked ? new Set(items.map((i: any) => i.id)) : new Set())} label={l("تحديد الكل في الصفحة", "Select all on page")} />
                </th>
                <SortableTh label={l("التسجيل", "Recording")} sortKey="title" sort={sort} order={order} onSort={sortByHeader} />
                <SortableTh label={l("مقدّم الطلب", "Uploader")} sortKey="uploader" sort={sort} order={order} onSort={sortByHeader} />
                <SortableTh label={l("أُرسل", "Submitted")} sortKey="created_at" sort={sort} order={order} onSort={sortByHeader} />
                <SortableTh label={l("الملف", "File")} sortKey="file_size" sort={sort} order={order} onSort={sortByHeader} />
                <SortableTh label={l("التحليل", "Analysis")} sortKey="analysis_status" sort={sort} order={order} onSort={sortByHeader} />
                <SortableTh label={l("الحالة", "Status")} sortKey="status" sort={sort} order={order} onSort={sortByHeader} />
                <th className="text-end">{l("إجراء", "Action")}</th>
              </tr>
              <ColumnFilterRow cells={uploadFilterCells} values={uploadFilterValues} onChange={changeFilter} onClear={clearFilters} activeCount={activeFilterCount} visible={showFilters} />
            </thead>
            <tbody>
              {!items.length && <tr><td colSpan={8} className="py-6 text-center text-sm text-muted">{l("لا توجد طلبات مطابقة لعوامل التصفية.", "No upload requests match the column filters.")}</td></tr>}
              {items.map((u: any) => (
                <tr key={u.id} className={cn("hover:bg-surface2/40", selected.has(u.id) && "bg-gold/[0.06]")}>
                  <td>
                    <input type="checkbox" className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]" checked={selected.has(u.id)} onChange={() => setSelected((prev) => { const n = new Set(prev); n.has(u.id) ? n.delete(u.id) : n.add(u.id); return n; })} aria-label={l("تحديد", "Select")} />
                  </td>
                  <td>
                    <div className="font-bold">{u.title}</div>
                    <div className="mt-0.5 text-[11px] text-muted ltr">{u.id}</div>
                  </td>
                  <td>
                    <div className="text-sm font-semibold">{u.uploader?.name || l("ضيف", "Guest")}</div>
                    <div className="text-[11px] text-muted" dir="ltr">{u.uploader?.email || u.contact_email || "—"}</div>
                  </td>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(u.created_at, locale)}<div className="text-[10px] text-muted">{timeAgo(u.created_at, locale)}</div></td>
                  <td className="text-xs">{u.original_filename || "—"}<div className="text-[10px] text-muted">{formatBytes(u.file_size, locale)} • {u.real_format || "—"}</div></td>
                  <td>
                    <Badge tone={u.analysis_status === "READY" ? "success" : u.analysis_status === "FAILED" ? "danger" : "gold"}>{u.analysis_status === "READY" ? l("جاهز", "Ready") : u.analysis_status === "FAILED" ? l("فشل", "Failed") : l("قيد الانتظار", "Queued")}</Badge>
                  </td>
                  <td><StatusBadge status={u.status} /></td>
                  <td className="text-end">
                    <Link to={to(`/staff/uploads/${u.id}`)} className={cn("btn-sm", u.status === "PENDING" ? "btn-primary" : "btn-secondary")}>{u.status === "PENDING" ? l("مراجعة", "Review") : l("عرض", "View")}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </StaffResizableTable>
        </div>
      )}
      {data && data.pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button>
          <span className="text-xs text-muted">{num(page, locale)} / {num(data.pages, locale)}</span>
          <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// Upload detail / review form
// ===========================================================================
export function StaffUploadDetail() {
  const { uploadId } = useParams();
  const { t, l, locale, to } = useI18n();
  const { toast } = useToast();
  const nav = useNavigate();
  const [upload, setUpload] = useState<any | null>(null);
  const [options, setOptions] = useState<any | null>(null);
  const [surahs, setSurahs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [genreId, setGenreId] = useState("");
  const [performerNames, setPerformerNames] = useState<string[]>([]);
  const [placeName, setPlaceName] = useState("");
  const [locationCategoryId, setLocationCategoryId] = useState("");
  const [maqamat, setMaqamat] = useState<string[]>([]);
  const [lyricists, setLyricists] = useState("");
  const [hadithBook, setHadithBook] = useState("");
  const [hadithRefs, setHadithRefs] = useState<HadithRef[]>([]);
  const [quranRefs, setQuranRefs] = useState<QuranRef[]>([]);
  const [riwayaId, setRiwayaId] = useState("hafs");
  const [recDate, setRecDate] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [remoteArt, setRemoteArt] = useState("");
  const [generateLyrics, setGenerateLyrics] = useState(true);
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!uploadId) return;
    setLoading(true);
    try {
      const [d, opt, sr] = await Promise.all([get(`/api/staff/uploads/${uploadId}`), get("/api/options"), get("/api/surahs").catch(() => ({ surahs: [] }))]);
      const u = d.upload;
      setUpload(u);
      setOptions(opt);
      setSurahs(sr.surahs || []);
      if (!upload) {
        setTitle(u.title || "");
        setGenreId(u.genre_id || "");
        const allPerformers = opt?.performers || [];
        setPerformerNames((u.performer_ids || []).map((id: string) => allPerformers.find((p: any) => p.id === id)?.name_ar || id).filter(Boolean));
        const pl = (opt?.places || []).find((p: any) => p.id === u.place_id);
        setPlaceName(pl ? (locale === "ar" ? pl.display_ar || pl.name_ar : pl.display_en || pl.name_ar) : "");
        setLyricists((u.lyricists || []).join("، "));
        setHadithBook(u.hadith_book || "");
        const y = u.recording_year;
        const mo = u.recording_month;
        const da = u.recording_day;
        setRecDate(y ? `${String(y).padStart(4, "0")}${u.recording_precision !== "year" && mo ? `-${String(mo).padStart(2, "0")}` : ""}${u.recording_precision === "day" && da ? `-${String(da).padStart(2, "0")}` : ""}` : "");
      }
    } catch (e) {
      toast(errText(e, locale), "error");
      setError(errText(e, locale));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadId, locale]);
  useEffect(() => {
    load();
  }, [load]);

  const genreRoot = useMemo(() => {
    const genres = options?.genres || [];
    const byId = new Map<string, any>(genres.map((g: any) => [g.id, g]));
    let cur = byId.get(genreId);
    const seen = new Set<string>();
    while (cur && cur.parent_id && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parent_id);
    }
    return cur?.id || null;
  }, [genreId, options]);
  const isQuran = genreRoot === "recitations";
  const isHadith = genreRoot === "hadith";
  const isLyricist = genreRoot === "nasheeds" || genreRoot === "hidaa";
  const maqamatAll: any[] = options?.maqamat || [];
  const riwayat: any[] = options?.riwayat || [];
  const analysis = upload?.analysis || {};
  const suggestions = upload?.suggestions || {};
  const probe = analysis.probe || {};
  const transcript = analysis.transcript || {};
  const origTags: any[] = analysis.original_tags?.tags || [];

  const appliedTagFields = (payload: any) => {
    // Fill matching existing IDs from raw tag suggestions (exact taxonomy matches only).
    const tagsug = suggestions.tags || {};
    const genres = options?.genres || [];
    if (tagsug.genre) {
      const g = genres.find((x: any) => (x.name_ar || "").trim().toLowerCase() === String(tagsug.genre).trim().toLowerCase());
      if (g) payload.genre_id = g.id;
    }
    if (tagsug.title) payload.title = String(tagsug.title).slice(0, 300);
  };

  const applySuggestionQuran = (s: any) => {
    setQuranRefs((prev) => [...prev, { surah: Number(s.surah), ayahs: (s.ayahs || []).map(Number) }]);
    if (!riwayaId) setRiwayaId("hafs");
    toast(l("أُضيفت السورة المقترحة إلى مراجع القرآن — راجعها قبل الاعتماد.", "Suggested surah added to Quran references — review before approval."), "info");
  };
  const toggleMaqam = (name: string) => setMaqamat((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));

  const approve = async () => {
    setError(null);
    if (!title.trim()) return setError(l("العنوان مطلوب.", "Title is required."));
    if (!genreId) return setError(l("اختر التصنيف.", "Choose a genre."));
    const payload: any = {
      title: title.trim(), genre_id: genreId, performer_names: performerNames, place_name: placeName.trim(), maqamat, lyricists: isLyricist ? lyricists.split(/[,،]/).map((s) => s.trim()).filter(Boolean) : [],
      custom_tags: tags, generate_lyrics: generateLyrics, recording_date: recDate.trim(),
    };
    if (locationCategoryId) payload.location_category_id = locationCategoryId;
    if (remoteArt.trim()) payload.artwork_remote_url = remoteArt.trim();
    if (isQuran) {
      payload.riwaya_id = riwayaId;
      payload.quran_refs = quranRefs;
    } else if (isHadith) {
      payload.hadith_book = hadithBook.trim();
      payload.hadith_refs = hadithRefs;
    }
    setBusy("approve");
    try {
      await post(`/api/staff/uploads/${uploadId}/approve`, payload);
      toast(l(`اعتُمد الطلب وأُنشئ التسجيل بالإصدار 1. تجري المعالجة والتوقيع في الخلفية.`, `Request approved and track created at version 1. Processing and signing are running in the background.`), "success");
      nav(to("/staff/tracks"));
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (rejectReason.trim().length < 3) return setError(l("اكتب سبب الرفض (3 أحرف على الأقل).", "Enter a rejection reason (at least 3 characters)."));
    setBusy("reject");
    setError(null);
    try {
      await post(`/api/staff/uploads/${uploadId}/reject`, { reason: rejectReason.trim() });
      toast(l("رُفض الطلب وأُشعر مقدّم الطلب بالسبب.", "Request rejected and the uploader was notified with the reason."), "success");
      nav(to("/staff/uploads"));
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setBusy(null);
    }
  };

  if (loading && !upload) return <PageLoader />;
  if (!upload) return <EmptyState title={t("error_generic")} description={error || ""} action={<Button onClick={load}>{t("retry")}</Button>} />;
  const isPending = upload.status === "PENDING";
  const mappedFields = (analysis.mapped_tags?.fields || suggestions.tags || {}) as Record<string, any>;
  const asList = (v: any) => (Array.isArray(v) ? v.filter(Boolean).map(String) : v ? [String(v)] : []);
  const mappedRows: { label: string; value: string }[] = [
    { label: l("العنوان", "Title"), value: String(mappedFields.title || "") },
    { label: l("التصنيف", "Genre"), value: String(mappedFields.genre || "") },
    { label: l("المؤدون", "Performers"), value: asList(mappedFields.performers).join(locale === "ar" ? "، " : ", ") },
  ];
  if (genreRoot === "recitations") {
    mappedRows.push({ label: l("المقامات", "Maqamat"), value: asList(mappedFields.maqamat).join(locale === "ar" ? "، " : ", ") });
    mappedRows.push({ label: l("الرواية", "Riwaya"), value: String(mappedFields.riwaya || mappedFields.riwaya_or_conductor || "") });
  } else if (genreRoot === "nasheeds" || genreRoot === "hidaa") {
    mappedRows.push({ label: l("كاتب الكلمات", "Lyricists"), value: asList(mappedFields.lyricists).join(locale === "ar" ? "، " : ", ") });
  } else if (genreRoot === "hadith") {
    mappedRows.push({ label: l("كتاب الحديث", "Hadith book"), value: String(mappedFields.hadith_book || "") });
  } else {
    mappedRows.push({ label: l("المرجع", "Reference"), value: String(mappedFields.riwaya_or_conductor || "") });
  }
  mappedRows.push({ label: l("مكان التسجيل", "Recording place"), value: String(mappedFields.place || "") });
  mappedRows.push({ label: l("فئة المكان", "Location category"), value: String(mappedFields.location_category || "") });
  mappedRows.push({ label: l("تاريخ التسجيل", "Recording date"), value: String(mappedFields.recording_date || "") });
  return (
    <div className="space-y-5">
      <button onClick={() => nav(-1)} className="btn-ghost btn-sm -ms-2"><ArrowLeft size={16} /> {l("العودة إلى قائمة المراجعة", "Back to review queue")}</button>
      <div className="panel flex flex-wrap items-start justify-between gap-4 p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2"><StatusBadge status={upload.status} /><Badge tone="muted">{l("طلب رفع", "Upload request")} <span className="ltr">{upload.id}</span></Badge>{upload.is_guest && <Badge tone="gold">{l("ضيف", "Guest")}</Badge>}</div>
          <h1 className="mt-2 font-display text-2xl font-bold">{upload.title}</h1>
          <div className="mt-1 text-xs text-muted">{l("مقدّم الطلب", "Uploader")}: {upload.uploader?.name || l("ضيف", "Guest")}{" "}
            {(upload.uploader?.email || upload.contact_email) && <>(<span className="ltr">{upload.uploader?.email || upload.contact_email}</span>) </>}
            • {formatDateTime(upload.created_at, locale)} • {upload.original_filename || "—"} ({formatBytes(upload.file_size, locale)})</div>
        </div>
        {upload.track && (
          <Link to={to(`/staff/tracks?edit=${upload.track.id}`)} className="btn-secondary btn-sm"><AudioLines size={15} /> {l("فتح التسجيل", "Open track")}: {upload.track.title} (v{upload.track.version})</Link>
        )}
      </div>

      {!isPending && (
        <div className="rounded-3xl border border-line bg-surface2/60 p-5 text-sm leading-7 text-muted">
          {upload.status === "APPROVED" ? l("اعتُمد هذا الطلب. يمكن متابعة المعالجة وإدارة التسجيل من صفحة إدارة التسجيلات.", "This request was approved. Continue processing and manage the track from Track management.") : upload.status === "REJECTED" ? <>{l("رُفض هذا الطلب. السبب:", "This request was rejected. Reason:")} <span className="font-semibold text-ink">{upload.rejection_reason}</span></> : l("أُلغي هذا الطلب.", "This request was cancelled.")}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          {/* Preview */}
          <section className="panel p-5">
            <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><Eye size={18} className="text-gold" /> {l("معاينة الملف الأصلي (من الحجر الخاص)", "Original file preview (private quarantine)")}</h2>
            {upload.has_artwork && <img src={upload.artwork_url} alt="" className="mb-3 h-36 w-36 rounded-2xl border border-line object-cover" />}
            {upload.has_audio ? (
              <>
                <audio controls src={upload.audio_url} className="w-full" preload="metadata" />
                {upload.waveform_url && <div className="mt-3 rounded-2xl bg-surface2/50 p-3"><Waveform url={upload.waveform_url} height={54} bars={96} activeClass="bg-gold" inactiveClass="bg-line" /></div>}
                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="chip">{l("الصيغة", "Format")}: {probe.engine || upload.real_format || "—"} / {probe.format_name || "—"}</span>
                  <span className="chip">{l("المدة", "Duration")}: {formatDuration(probe.duration_sec || 0, locale)}</span>
                  <span className="chip">{l("الترميز", "Codec")}: {probe.codec || "—"}</span>
                  <span className="chip">{l("المعدل", "Rate")}: {probe.sample_rate ? `${num(probe.sample_rate, locale)} Hz` : "—"}</span>
                  <span className="chip">{l("القنوات", "Channels")}: {probe.channels ? num(probe.channels, locale) : "—"}</span>
                  <span className="chip">{l("معدل البت", "Bitrate")}: {probe.bitrate ? `${num(Math.round(probe.bitrate / 1000), locale)} kbps` : "—"}</span>
                </div>
              </>
            ) : (
              <p className="rounded-2xl bg-surface2/60 p-4 text-xs leading-6 text-muted">{l("الملف الأصلي لم يعد موجوداً في الحجر (يُحذف بعد نجاح المعالجة، أو ربما حُذف مع تسجيل فاشل).", "The original file is no longer in quarantine (removed after successful processing or with a deleted failed track).")}</p>
            )}
          </section>

          {/* Analysis */}
          <section className="panel p-5">
            <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><Sparkles size={18} className="text-gold" /> {l("تحليل النظام والاقتراحات", "Automated analysis & suggestions")}</h2>
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-line/70 bg-bg/35 p-3.5">
                  <div className="text-xs font-bold text-muted">{l("النسخ الصوتي التلقائي (Whisper محلي)", "Automatic transcription (local Whisper)")}</div>
                  {transcript.available ? <p className="mt-1.5 max-h-40 overflow-y-auto text-xs leading-6 text-ink/80" dir="rtl">{transcript.text || "—"}</p> : <p className="mt-1.5 text-xs leading-6 text-muted">{l("نموذج التعرف على الكلام غير متاح في هذه البيئة؛ يمكن توليد الكلمات للمحتوى غير القرآني يدوياً أو بعد تفعيل النموذج.", "Speech recognition model is unavailable in this environment; lyrics for non-Quran content can be added manually or generated once the model is enabled.")}</p>}
                </div>
                <div className="rounded-2xl border border-line/70 bg-bg/35 p-3.5">
                  <div className="text-xs font-bold text-muted">{l("بصمات الملف", "File fingerprints")}</div>
                  <div className="mt-1.5 break-all font-mono text-[10px] leading-5 text-muted ltr">{analysis.content_fingerprint || "—"}</div>
                  <div className="mt-1 break-all font-mono text-[10px] leading-5 text-muted ltr">{String(analysis.acoustic_fingerprint || "—").slice(0, 80)}{String(analysis.acoustic_fingerprint || "").length > 80 ? "…" : ""}</div>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-brand/25 bg-brand/[0.05] p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-brand"><Mic2 size={14} /> {l("اقتراح السور والآيات", "Quran surah/ayah suggestions")}</div>
                  {(suggestions.quran || []).length ? (
                    <ul className="mt-2 space-y-1.5">
                      {suggestions.quran.map((s: any, i: number) => (
                        <li key={i} className="flex items-center justify-between gap-2 text-xs">
                          <span>{formatQuranRefText({ surah: Number(s.surah), ayahs: (s.ayahs || []).map(Number) }, surahs, locale)} • {l("الثقة", "confidence")} {num(Math.round((s.confidence || 0) * 100), locale)}%</span>
                          {isQuran && <button type="button" className="btn-secondary btn-sm py-1" onClick={() => applySuggestionQuran(s)}>{l("استخدام", "Use")}</button>}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-[11px] leading-6 text-muted">{l("لا مقترحات سور من النص المتاح.", "No surah suggestions from the available text.")}</p>
                  )}
                </div>
                <div className="rounded-2xl border border-gold/30 bg-gold/[0.06] p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-gold"><AudioLines size={14} /> {l("اقتراح المقامات (تحليل نغمي)", "Maqam suggestions (pitch analysis)")}</div>
                  {(suggestions.maqam || []).length ? (
                    <ul className="mt-2 space-y-1.5">
                      {suggestions.maqam.map((m: any, i: number) => (
                        <li key={i} className="flex items-center justify-between gap-2 text-xs">
                          <span>{m.name} • {l("الثقة", "confidence")} {num(Math.round((m.confidence || 0) * 100), locale)}%</span>
                          <button type="button" className={cn("btn-sm py-1", maqamat.includes(m.name) ? "btn-primary" : "btn-secondary")} onClick={() => toggleMaqam(m.name)}>{maqamat.includes(m.name) ? l("مضاف", "Added") : l("إضافة", "Add")}</button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-[11px] leading-6 text-muted">{l("لا مقترحات مقامات.", "No maqam suggestions.")}</p>
                  )}
                </div>
              </div>
              {origTags.length > 0 && (
                <details open className="rounded-2xl border border-line/70 bg-bg/35 p-3.5">
                  <summary className="cursor-pointer text-xs font-bold text-muted">{l("وسوم الملف الأصلي", "Original file tags")} ({num(origTags.length, locale)})</summary>
                  <div className="mt-2 max-h-56 overflow-y-auto">
                    <table className="table-base text-xs">
                      <thead>
                        <tr>
                          <th>{l("اسم الوسم", "Tag name")}</th>
                          <th>{l("الرمز الأصلي", "Raw key")}</th>
                          <th>{l("القيمة", "Value")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {origTags.map((tg: any, i: number) => (
                          <tr key={i}>
                            <td className="whitespace-nowrap font-semibold text-ink">{tagLabel(tg.key, locale)}</td>
                            <td className="font-mono text-[10px] text-muted ltr">{tg.key}</td>
                            <td className="break-words" dir="auto">{tg.value}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
              <div className="rounded-2xl border border-gold/30 bg-gold/[0.05] p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-gold"><FileText size={14} /> {l("بيانات التسجيل المستخرجة من الوسوم حسب نوع التسجيل", "Track metadata mapped from tags for this audio type")}</div>
                <div className="mt-2 overflow-x-auto">
                  <table className="table-base text-xs">
                    <tbody>
                      {mappedRows.map((row) => (
                        <tr key={row.label}>
                          <td className="w-40 whitespace-nowrap font-semibold text-muted">{row.label}</td>
                          <td className="break-words" dir="auto">{row.value || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Review metadata form */}
        <div className="space-y-5">
          {isPending ? (
            <section className="panel p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-lg font-bold"><ShieldCheck size={18} className="text-gold" /> {l("بيانات التسجيل للمراجعة", "Recording metadata for review")}</h2>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    const tagsug = suggestions.tags || {};
                    const p: any = {};
                    appliedTagFields(p);
                    if (p.title) setTitle(p.title);
                    if (p.genre_id) setGenreId(p.genre_id);
                    if (tagsug.recording_date) setRecDate(String(tagsug.recording_date));
                    if (tagsug.lyricists?.length) setLyricists(tagsug.lyricists.join("، "));
                    if (tagsug.performers?.length) setPerformerNames(tagsug.performers.map((x: any) => String(x).trim()).filter(Boolean));
                    if (tagsug.place) setPlaceName(String(tagsug.place).trim());
                    if (tagsug.location_category) {
                      const needle = String(tagsug.location_category).trim().toLowerCase();
                      const cat = (options?.location_categories || []).find((c: any) => String(c.name_ar || "").trim().toLowerCase() === needle || String(c.name_en || "").trim().toLowerCase() === needle || String(c.id || "").toLowerCase() === needle);
                      if (cat) setLocationCategoryId(cat.id);
                    }
                    if (tagsug.maqamat?.length) {
                      const valid = tagsug.maqamat.filter((m: string) => maqamatAll.some((x: any) => x.name_ar === m));
                      if (valid.length) setMaqamat(valid);
                    }
                    if (tagsug.riwaya) {
                      const rw = (options?.riwayat || []).find((x: any) => x.name_ar === tagsug.riwaya);
                      if (rw) setRiwayaId(rw.id);
                    }
                    if (tagsug.hadith_book) setHadithBook(String(tagsug.hadith_book));
                    toast(l("طُبّقت الحقول المطابقة من وسوم الملف الأصلي حيث وُجدت.", "Matching fields from the original tags were applied where available."), "info");
                  }}
                >
                  {l("تعبئة من الوسوم", "Prefill from tags")}
                </button>
              </div>
              {error && <p className="mb-3 flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertTriangle size={15} className="mt-1 shrink-0" /> {error}</p>}
              <div className="space-y-3.5">
                <Field label={l("العنوان (بالعربية)", "Title (Arabic)")} required>
                  <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
                </Field>
                <Field label={l("نوع التسجيل", "Recording type")} required>
                  <select className="input" value={genreId} onChange={(e) => { setGenreId(e.target.value); }}>
                    <option value="">{l("اختر التصنيف…", "Choose genre…")}</option>
                    {(options?.genres || []).map((g: any) => (
                      <option key={g.id} value={g.id}>{locale === "ar" ? g.name_ar : g.name_en || g.name_ar}</option>
                    ))}
                  </select>
                </Field>
                <Field group label={l("المؤدون (بالترتيب)", "Performers (ordered)")}>
                  <PerformersInput value={performerNames} onChange={setPerformerNames} options={options?.performers || []} />
                </Field>
                <Field group label={l("مكان التسجيل", "Recording place")}>
                  <PlaceInput value={placeName} onChange={setPlaceName} options={options?.places || []} />
                </Field>
                <Field label={l("فئة المكان (اختيارية — تُشتق من المكان إن وُجدت)", "Location category (optional — inherited from place when set)")}>
                  <select className="input" value={locationCategoryId} onChange={(e) => setLocationCategoryId(e.target.value)}>
                    <option value="">{l("تلقائي من المكان / بدون", "Automatic from place / none")}</option>
                    {(options?.location_categories || []).map((c: any) => (
                      <option key={c.id} value={c.id}>{locale === "ar" ? c.name_ar : c.name_en || c.name_ar}</option>
                    ))}
                  </select>
                </Field>
                <Field group label={l("تاريخ التسجيل", "Recording date")}>
                  <RecordingDateInput value={recDate} onChange={setRecDate} locale={locale} />
                </Field>
                <Field label={l("المقامات (المعتمدة فقط)", "Maqamat (approved set only)")}>
                  <div className="flex flex-wrap gap-1.5">
                    {maqamatAll.map((m: any) => (
                      <button key={m.name_ar} type="button" onClick={() => toggleMaqam(m.name_ar)} className={cn("chip py-1.5 transition", maqamat.includes(m.name_ar) && "chip-active")}>{m.name_ar}</button>
                    ))}
                  </div>
                </Field>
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
                    <Field label={l("كتاب الحديث (اختياري — يُكتب في حقل الرواية/المرجع)", "Hadith book (optional — written to conductor/reference)")}>
                      <input className="input" value={hadithBook} onChange={(e) => setHadithBook(e.target.value)} maxLength={200} placeholder={l("مثال: كتاب الإيمان", "e.g. كتاب الإيمان")} />
                    </Field>
                    <Field label={l("الفصول والأرقام (اختيارية — تُكتب في العنوان الفرعي/المرجع)", "Chapters/numbers (optional — written to subtitle/reference)")}>
                      <HadithRefsEditor value={hadithRefs} onChange={setHadithRefs} allowEmpty />
                    </Field>
                  </>
                )}
                {isLyricist && (
                  <Field label={l("كاتب الكلمات (للأناشيد والحداء فقط)", "Lyricist (nasheeds & hidaa only)")}>
                    <input className="input" value={lyricists} onChange={(e) => setLyricists(e.target.value)} placeholder={l("أسماء مفصولة بفاصلة", "Comma-separated names")} />
                  </Field>
                )}
                {!rootIdKnown(genreRoot) && <p className="rounded-xl bg-surface2/60 px-3 py-2 text-[11px] leading-6 text-muted">{l("اختر التصنيف لتظهر الحقول الشرطية الخاصة بنوع الصوت (الرواية والسور للقرآن، الكتاب والفصول للأحاديث، كاتب الكلمات للأناشيد والحداء).", "Choose a genre to reveal conditional fields (riwaya/Quran sets for recitations, book/chapters for Hadith, lyricist for nasheeds/hidaa).")}</p>}
                <Field group label={l("وسوم مخصصة (بيانات منصة للاكتشاف، غير مضمّنة)", "Custom tags (platform discovery data, never embedded)")}>
                  <TagsInput value={tags} onChange={setTags} />
                </Field>
                <Field label={l("استبدال الغلاف بصورة من رابط HTTPS (اختياري)", "Replace artwork with an HTTPS image URL (optional)")} hint={l("يُجلب من الخادم مع حظر العناوين الخاصة والمحلية وتحديد الحجم والنوع.", "Fetched server-side with SSRF protection, size cap and image-only validation.")}>
                  <input className="input ltr" dir="ltr" value={remoteArt} onChange={(e) => setRemoteArt(e.target.value)} placeholder="https://example.com/cover.jpg" />
                </Field>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-line bg-bg/35 p-3 text-xs leading-6">
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-[rgb(var(--c-brand))]" checked={generateLyrics} onChange={(e) => setGenerateLyrics(e.target.checked)} />
                  <span>{l("توليد مسودة كلمات متزامنة تلقائياً بعد نجاح المعالجة (يمكن للمراجع تعديلها واعتمادها لاحقاً).", "Automatically generate a synchronized lyrics draft after processing succeeds (reviewers can edit and approve it later).")}</span>
                </label>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <Button onClick={approve} loading={busy === "approve"} disabled={!!busy} className="h-11" icon={<CheckCircle2 size={17} />}>{l("اعتماد وإنشاء التسجيل (v1)", "Approve & create track (v1)")}</Button>
                  <Button variant="secondary" onClick={() => nav(to("/staff/uploads"))} disabled={!!busy}>{t("cancel")}</Button>
                </div>
                <div className="rounded-2xl border border-danger/25 bg-danger/[0.04] p-3.5">
                  <div className="mb-2 text-xs font-bold text-danger">{l("أو ارفض الطلب مع سبب إلزامي", "Or reject the request with a required reason")}</div>
                  <textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} className="input min-h-[70px] text-sm" maxLength={1000} placeholder={l("سبب الرفض الذي سيُرسل إلى مقدّم الطلب…", "The rejection reason sent to the uploader…")} />
                  <Button variant="danger" size="sm" className="mt-2" onClick={reject} loading={busy === "reject"} disabled={!!busy} icon={<XCircle size={15} />}>{l("رفض الطلب", "Reject request")}</Button>
                </div>
              </div>
            </section>
          ) : (
            <section className="panel p-5 text-sm leading-7 text-muted">
              {l("تمت مراجعة هذا الطلب مسبقاً ولا يمكن تعديل نموذج الاعتماد. يمكنك مراجعة التسجيل الناتج من إدارة التسجيلات.", "This request has already been reviewed. You can inspect the resulting track in Track management.")}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function rootIdKnown(root: string | null): boolean {
  return !!root;
}

// ===========================================================================
// Lyrics review queue
// ===========================================================================
export function StaffLyricsQueue() {
  const { t, l, locale, to } = useI18n();
  const { toast } = useToast();
  const nav = useNavigate();
  const [status, setStatus] = useState("DRAFT");
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await get(`/api/staff/lyrics?status=${status}&page=${page}&per_page=20&q=${encodeURIComponent(q.trim())}`));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [status, page, q, toast, locale]);
  useEffect(() => {
    load();
  }, [load]);
  const counts = data?.counts || {};
  const tabs = [
    { id: "DRAFT", label: l("مسودات بانتظار المراجعة", "Drafts to review"), count: counts.DRAFT || 0 },
    { id: "APPROVED", label: l("معتمدة ومضمّنة", "Approved & embedded"), count: counts.APPROVED || 0 },
    { id: "NONE", label: l("بدون كلمات", "No lyrics yet"), count: counts.NONE || 0 },
    { id: "ALL", label: t("all") },
  ];
  const items = data?.items || [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">{l("مراجعة الكلمات المتزامنة", "Synchronized lyrics review")}</h1>
          <p className="mt-1 max-w-3xl text-sm leading-7 text-muted">{l("يولّد النظام مسودة تلقائية (نص عثماني معتمد للقرآن مع محاذاة الأنفاس، أو نصوص مراجع الحديث، أو عبارات الأذان، أو نسخ صوتي للأناشيد). راجع كل مقطع ووقته ثم اعتمد — الاعتماد يضمّن الكلمات في الملف الرئيسي ويعيد توقيعه ويزيد الإصدار.", "Automation always produces a draft (standard Uthmani text aligned by breath continuity for Quran, corpus text for Hadith, fixed phrases for Adhan, raw transcription for nasheeds). Review each segment and timing, then approve — approval embeds lyrics in the master, re-signs it and increments the version.")}</p>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); setPage(1); load(); }} className="relative min-w-[220px]">
          <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} className="input h-10 rounded-full ps-9 text-sm" placeholder={l("ابحث في التسجيلات…", "Search recordings…")} />
        </form>
      </div>
      <Tabs tabs={tabs} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
      {loading && !data ? <PageLoader /> : !items.length ? (
        <EmptyState icon={<Mic2 size={28} />} title={l("لا توجد عناصر في هذه القائمة", "Nothing in this queue")} description={l("عند اعتماد تسجيل جديد أو الضغط على «توليد كلمات» ستظهر المسودات هنا للمراجعة.", "Drafts appear here for review when a new track is approved or you choose “Generate lyrics”.")} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((it: any) => (
            <article key={it.track.id} className="panel flex flex-col p-4">
              <div className="flex items-start gap-3">
                <Cover track={it.track} className="h-16 w-16" rounded="rounded-xl" iconSize={14} />
                <div className="min-w-0 flex-1">
                  <Link to={to(`/staff/lyrics/${it.track.id}`)} className="line-clamp-2 font-display text-base font-bold hover:text-brand">{it.track.title}</Link>
                  <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">{(it.track.performers || []).map((p: any) => p.name_ar).join("، ") || "—"}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {it.lyrics.status ? <Badge tone={it.lyrics.status === "APPROVED" ? "success" : "gold"}>{it.lyrics.status === "APPROVED" ? l("معتمدة", "Approved") : l("مسودة", "Draft")}</Badge> : <Badge tone="muted">{l("بدون كلمات", "No lyrics")}</Badge>}
                    <StatusBadge status={it.track.status} staff />
                  </div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 rounded-2xl bg-surface2/60 p-2.5 text-center text-[11px]">
                <div className="flex flex-col justify-center"><div className="font-bold leading-5 text-ink">{countPhrase(it.lyrics.segment_count, locale, "segment")}</div></div>
                <div><div className="font-bold text-ink">{it.lyrics.confidence != null ? `${num(Math.round(it.lyrics.confidence * 100), locale)}%` : "—"}</div><div className="text-muted">{l("الثقة", "confidence")}</div></div>
                <div><div className="font-bold text-ink">{it.lyrics.updated_at ? timeAgo(it.lyrics.updated_at, locale) : "—"}</div><div className="text-muted">{l("آخر تحديث", "updated")}</div></div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="truncate text-[11px] text-muted">{it.lyrics.source || "—"}</span>
                <Button size="sm" onClick={() => nav(to(`/staff/lyrics/${it.track.id}`))} icon={<Mic2 size={15} />}>{it.lyrics.status === "APPROVED" ? l("عرض", "View") : l("فتح المحرر", "Open editor")}</Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {data && data.pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button>
          <span className="text-xs text-muted">{num(page, locale)} / {num(data.pages, locale)}</span>
          <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button>
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// Lyrics editor
// ===========================================================================
export function StaffLyricsEditor() {
  const { trackId } = useParams();
  const { t, l, locale, to } = useI18n();
  const { toast } = useToast();
  const nav = useNavigate();
  const [track, setTrack] = useState<Track | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [source, setSource] = useState<string>("");
  const [segments, setSegments] = useState<LyricSegment[]>([]);
  const [originalJson, setOriginalJson] = useState("[]");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [generateBusy, setGenerateBusy] = useState(false);
  const [audioTime, setAudioTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const segRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const [surahs, setSurahs] = useState<any[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    get("/api/surahs").then((d) => setSurahs(d.surahs || [])).catch(() => undefined);
  }, []);

  const surahName = (n: number | null | undefined) => {
    if (!n) return "";
    const s = surahs.find((x: any) => Number(x.number) === Number(n));
    return s ? (locale === "ar" ? s.name_ar : s.name_en || s.name_ar) : "";
  };

  const applyLyricsPayload = (lyr: any, keepTrack?: Track | null) => {
    setStatus(lyr?.status || null);
    setSource(lyr?.source || "");
    const segs = (lyr?.segments || []).map((s: any) => ({ ...s }));
    setSegments(segs);
    setOriginalJson(JSON.stringify(segs));
    if (keepTrack) setTrack(keepTrack);
  };

  const load = useCallback(async (silent = false) => {
    if (!trackId) return;
    if (!silent) setLoading(true);
    try {
      const d = await get(`/api/staff/lyrics/${trackId}`);
      setTrack(d.track);
      applyLyricsPayload(d.lyrics || {}, d.track);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [trackId, toast, locale]);
  useEffect(() => {
    load();
  }, [load]);

  const dirty = JSON.stringify(segments) !== originalJson;
  const locked = status === "APPROVED";
  const durationMs = Math.round(Number(track?.duration_sec || 0) * 1000);

  // The lyric section currently being played (used to highlight it and follow
  // playback by scrolling the list while audio is running).
  const activeSegIdx = useMemo(() => {
    const ms = Math.round(audioTime * 1000);
    let best = -1;
    segments.forEach((s, i) => {
      if (ms >= s.start_ms && ms < s.end_ms) best = i;
    });
    return best;
  }, [segments, audioTime]);

  useEffect(() => {
    if (!isPlaying || activeSegIdx < 0) return;
    const el = segRefs.current[activeSegIdx];
    if (!el) return;
    const focused = document.activeElement as HTMLElement | null;
    if (focused && el.contains(focused) && (focused.tagName === "TEXTAREA" || focused.tagName === "INPUT")) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeSegIdx, isPlaying]);

  const errors = useMemo(() => {
    const errs: string[] = [];
    const sorted = [...segments].sort((a, b) => a.start_ms - b.start_ms);
    sorted.forEach((s, i) => {
      if (!String(s.text || "").trim()) errs.push(l(`المقطع ${i + 1}: النص فارغ`, `Segment ${i + 1}: empty text`));
      if (s.start_ms < 0 || s.end_ms <= s.start_ms) errs.push(l(`المقطع ${i + 1}: البداية يجب أن تسبق النهاية`, `Segment ${i + 1}: start must be before end`));
      if (i > 0 && s.start_ms < sorted[i - 1].end_ms) errs.push(l(`المقطع ${i + 1}: يتداخل مع المقطع السابق`, `Segment ${i + 1}: overlaps the previous segment`));
      if (durationMs && s.end_ms > durationMs + 300) errs.push(l(`المقطع ${i + 1}: يتجاوز مدة التسجيل`, `Segment ${i + 1}: extends past track duration`));
    });
    return Array.from(new Set(errs));
  }, [segments, durationMs, l]);

  const update = (idx: number, patch: Partial<LyricSegment>) => setSegments((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  const remove = (idx: number) => setSegments((prev) => prev.filter((_, i) => i !== idx));
  const addSegment = (afterIdx?: number) => {
    const sorted = [...segments].sort((a, b) => a.start_ms - b.start_ms);
    const prevEnd = sorted.length ? sorted[sorted.length - 1].end_ms : 0;
    const start = Math.max(prevEnd, Math.round(audioTime * 1000));
    const end = Math.min(durationMs || start + 3000, start + 3000);
    const seg: LyricSegment = { start_ms: start, end_ms: Math.max(start + 300, end), text: "", source: "manual", confidence: null };
    setSegments((prev) => {
      const copy = [...prev];
      const idx = afterIdx !== undefined ? afterIdx + 1 : copy.length;
      copy.splice(idx, 0, seg);
      return copy;
    });
  };
  const splitSegment = (idx: number) => {
    setSegments((prev) => {
      const s = prev[idx];
      if (!s) return prev;
      const words = String(s.text || "").trim().split(/\s+/);
      if (words.length < 2) {
        toast(l("قسّم النص يدوياً أولاً (كلمتان على الأقل) ثم أعد التقسيم.", "Add at least two words before splitting."), "info");
        return prev;
      }
      const midWord = Math.ceil(words.length / 2);
      const midMs = Math.round((s.start_ms + s.end_ms) / 2);
      const first: LyricSegment = { ...s, end_ms: midMs, text: words.slice(0, midWord).join(" ") };
      const second: LyricSegment = { ...s, id: undefined, start_ms: midMs, text: words.slice(midWord).join(" "), source: "manual" };
      const copy = [...prev];
      copy.splice(idx, 1, first, second);
      return copy;
    });
  };
  const mergeNext = (idx: number) => {
    setSegments((prev) => {
      if (idx < 0 || idx >= prev.length - 1) return prev;
      const a = prev[idx], b = prev[idx + 1];
      const merged: LyricSegment = { ...a, end_ms: Math.max(a.end_ms, b.end_ms), text: `${a.text} ${b.text}`.trim(), confidence: a.confidence != null && b.confidence != null ? Math.round(((a.confidence + b.confidence) / 2) * 1000) / 1000 : a.confidence };
      const copy = [...prev];
      copy.splice(idx, 2, merged);
      return copy;
    });
  };
  const reorder = (idx: number, dir: -1 | 1) => {
    setSegments((prev) => {
      const j = idx + dir;
      if (j < 0 || j >= prev.length) return prev;
      // Swap the lyric content across the two time slots, preserving a monotonic timeline.
      const copy = prev.map((s) => ({ ...s }));
      const a = copy[idx], b = copy[j];
      const contentA = { text: a.text, surah: a.surah, ayah: a.ayah, chapter: a.chapter, hadith_number: a.hadith_number, confidence: a.confidence };
      const contentB = { text: b.text, surah: b.surah, ayah: b.ayah, chapter: b.chapter, hadith_number: b.hadith_number, confidence: b.confidence };
      copy[idx] = { ...a, ...contentB, source: "manual" };
      copy[j] = { ...b, ...contentA, source: "manual" };
      return copy;
    });
  };
  const nudge = (idx: number, deltaMs: number) => {
    setSegments((prev) => {
      const s = prev[idx];
      if (!s) return prev;
      const prevEnd = idx > 0 ? prev[idx - 1].end_ms : 0;
      const nextStart = idx < prev.length - 1 ? prev[idx + 1].start_ms : durationMs ? durationMs + 250 : Number.MAX_SAFE_INTEGER;
      const len = s.end_ms - s.start_ms;
      let start = s.start_ms + deltaMs;
      let end = s.end_ms + deltaMs;
      if (start < prevEnd) { start = prevEnd; end = start + len; }
      if (end > nextStart) { end = nextStart; start = Math.max(prevEnd, end - len); }
      if (end <= start) return prev;
      const copy = [...prev];
      copy[idx] = { ...s, start_ms: start, end_ms: end };
      return copy;
    });
  };
  const playFrom = (startMs: number, endMs?: number) => {
    const a = audioRef.current;
    if (!a) return;
    try {
      a.currentTime = Math.max(0, startMs / 1000);
    } catch { /* ignore */ }
    a.play().catch(() => undefined);
  };

  const saveDraft = async (silentSuccess = false) => {
    if (errors.length) {
      toast(l("أصلح أخطاء التحقق قبل الحفظ.", "Fix validation errors before saving."), "info");
      return false;
    }
    setBusy("save");
    try {
      const d = await put(`/api/staff/lyrics/${trackId}`, { segments, source: source || "manual" });
      applyLyricsPayload(d.lyrics || {});
      if (!silentSuccess) toast(l("حُفظت المسودة. لم يُغيَّر الملف الرئيسي ولا الإصدار.", "Draft saved. The master and version are unchanged."), "success");
      return true;
    } catch (e) {
      toast(errText(e, locale), "error");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const approve = async () => {
    if (errors.length) return toast(l("أصلح أخطاء التحقق قبل الاعتماد.", "Fix validation errors before approving."), "info");
    if (!segments.length) return toast(l("أضف مقطعاً واحداً على الأقل قبل الاعتماد.", "Add at least one segment before approving."), "info");
    setBusy("approve");
    try {
      const d = await post(`/api/staff/lyrics/${trackId}/approve`, { segments });
      applyLyricsPayload(d.lyrics || {}, d.track);
      toast(l(`اعتُمدت الكلمات وضُمّنت في الملف الرئيسي وأُعيد توقيعه — الإصدار الآن v${d.result?.version}${d.result?.bumped ? " (+1)" : ""}. أُبطلت نسخ التنزيل المخزنة.`, `Lyrics approved, embedded in the master and re-signed — now v${d.result?.version}${d.result?.bumped ? " (+1)" : ""}. Download copies invalidated.`), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const unpublish = async () => {
    setBusy("unpublish");
    try {
      const d = await post(`/api/staff/lyrics/${trackId}/unpublish`, {});
      applyLyricsPayload(d.lyrics || {}, d.track);
      toast(l(`أُلغي نشر الكلمات إلى مسودة، وأُزيلت من الملف الرئيسي وأُعيد توقيعه — الإصدار الآن v${d.result?.version}.`, `Lyrics unpublished to draft, removed from the master and re-signed — now v${d.result?.version}.`), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const removeLyrics = async () => {
    setBusy("delete");
    setConfirmDelete(false);
    try {
      const d = await del(`/api/staff/lyrics/${trackId}`);
      if (d.track) setTrack(d.track);
      setStatus(null); setSource(""); setSegments([]); setOriginalJson("[]");
      toast(d.result?.bumped ? l(`حُذفت الكلمات وأُعيد توقيع الملف الرئيسي — الإصدار الآن v${d.result.version}.`, `Lyrics deleted and master re-signed — now v${d.result.version}.`) : l("حُذفت مسودة الكلمات.", "Lyrics draft deleted."), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const generate = async () => {
    if (locked) return;
    setGenerateBusy(true);
    try {
      const res = await post<{ job_id: number }>(`/api/staff/tracks/${trackId}/generate-lyrics`, {});
      if (dirty) {
        toast(l("أُضيف التوليد إلى قائمة المهام. لديك تغييرات غير محفوظة قد يستبدلها التوليد عند اكتماله.", "Generation queued. Your unsaved edits may be replaced once it completes."), "info");
      } else {
        toast(l("أُضيف توليد الكلمات إلى قائمة المهام…", "Lyrics generation queued…"), "info");
      }
      const jobId = res.job_id;
      let tries = 0;
      const poll = async () => {
        tries++;
        try {
          const jr = await get(`/api/staff/jobs/${jobId}`);
          const status = jr?.job?.status;
          if (status === "DONE") {
            const d = await get(`/api/staff/lyrics/${trackId}`);
            const lyr = d.lyrics || {};
            setTrack(d.track);
            applyLyricsPayload(lyr, d.track);
            setGenerateBusy(false);
            toast(l(`اكتمل التوليد: ${countPhrase(lyr.segment_count || 0, "ar", "segment")} (${lyr.source || ""}). راجع المسودة ثم اعتمدها.`, `Generation finished: ${countPhrase(lyr.segment_count || 0, "en", "segment")} (${lyr.source || ""}). Review the draft and approve.`), "success");
            return;
          }
          if (status === "FAILED") {
            setGenerateBusy(false);
            toast(l(`تعذر التوليد: ${jr?.job?.error || "خطأ غير معروف"}`, `Generation failed: ${jr?.job?.error || "unknown error"}`), "error");
            return;
          }
          if (tries > 120) {
            setGenerateBusy(false);
            toast(l("ما زال التوليد قيد التنفيذ. حدّث الصفحة بعد قليل.", "Generation is still running. Refresh in a moment."), "info");
            return;
          }
          window.setTimeout(poll, 1500);
        } catch {
          window.setTimeout(poll, 2000);
        }
      };
      window.setTimeout(poll, 1200);
    } catch (e) {
      setGenerateBusy(false);
      toast(errText(e, locale), "error");
    }
  };

  if (loading && !track) return <PageLoader />;
  if (!track) return <EmptyState title={t("error_generic")} action={<Button onClick={() => nav(to("/staff/lyrics"))}>{l("العودة لقائمة الكلمات", "Back to lyrics queue")}</Button>} />;

  const avgConf = (() => {
    const c = segments.map((s) => s.confidence).filter((x): x is number => x != null);
    return c.length ? Math.round((c.reduce((a, b) => a + b, 0) / c.length) * 100) : null;
  })();

  return (
    <div className="space-y-5">
      <button onClick={() => nav(to("/staff/lyrics"))} className="btn-ghost btn-sm -ms-2"><ArrowLeft size={16} /> {l("العودة إلى مراجعة الكلمات", "Back to lyrics review")}</button>

      {/* Header card */}
      <div className="panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <Cover track={track} className="h-16 w-16" rounded="rounded-xl" iconSize={14} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {status === "APPROVED" ? <Badge tone="success"><CheckCircle2 size={12} /> {l("معتمدة ومضمّنة في الرئيسي", "Approved & embedded")}</Badge> : status === "DRAFT" ? <Badge tone="gold">{l("مسودة (غير مضمّنة)", "Draft (not embedded)")}</Badge> : <Badge tone="muted">{l("بدون كلمات", "No lyrics")}</Badge>}
                <StatusBadge status={track.status} staff />
                <Badge tone="brand">{l("الإصدار", "Version")} {num(track.version, locale)}</Badge>
              </div>
              <h1 className="mt-1.5 font-display text-2xl font-bold">{track.title}</h1>
              <div className="mt-0.5 text-xs text-muted">{(track.performers || []).map((p) => p.name_ar).join("، ") || "—"} • {formatDuration(track.duration_sec, locale)} • {l("المصدر", "Source")}: {source || "—"}{avgConf != null ? ` • ${l("متوسط الثقة", "avg confidence")} ${num(avgConf, locale)}%` : ""}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {!locked && <Button size="sm" variant="secondary" onClick={generate} loading={generateBusy} icon={<Wand2 size={15} />}>{status ? l("إعادة التوليد (تستبدل المسودة)", "Regenerate (replaces draft)") : l("توليد مسودة تلقائية", "Generate draft")}</Button>}
            {!locked && <Button size="sm" variant="secondary" onClick={() => addSegment()} icon={<Plus size={15} />}>{l("إضافة مقطع", "Add segment")}</Button>}
            {!locked && <Button size="sm" variant="secondary" onClick={() => saveDraft()} loading={busy === "save"} disabled={!dirty || !!busy} icon={<Save size={15} />}>{l("حفظ المسودة", "Save draft")}</Button>}
            {!locked && <Button size="sm" onClick={approve} loading={busy === "approve"} disabled={!!busy || !segments.length} icon={<CheckCircle2 size={15} />}>{l("اعتماد وضمّن في الرئيسي", "Approve & embed")}</Button>}
            {locked && <Button size="sm" variant="secondary" onClick={unpublish} loading={busy === "unpublish"} icon={<RefreshCw size={15} />}>{l("إلغاء النشر إلى مسودة", "Unpublish to draft")}</Button>}
            {status && <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)} icon={<Trash2 size={15} />}>{l("حذف الكلمات", "Delete lyrics")}</Button>}
          </div>
        </div>
        {locked && (
          <div className="mt-3 rounded-2xl border border-success/30 bg-success/[0.07] px-3.5 py-2.5 text-xs leading-6 text-ink/80">
            {l("الكلمات المعتمدة مقفلة ومضمّنة في الملف الرئيسي وموقّعة. لإجراء أي تعديل ألغِ نشرها إلى مسودة أولاً (سيُعاد توقيع الرئيسي ويزيد الإصدار بمقدار 1)، ثم عدّل واعتمد مجدداً.", "Approved lyrics are locked, embedded in the signed master. To edit, first unpublish to draft (the master is re-signed and the version increments by 1), then edit and approve again.")}
          </div>
        )}
        {!locked && dirty && <div className="mt-3 rounded-2xl border border-gold/35 bg-gold/[0.08] px-3.5 py-2.5 text-xs font-semibold text-gold">{l("لديك تغييرات غير محفوظة على المسودة.", "You have unsaved draft changes.")}</div>}
        {locked && dirty && <div className="mt-3 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger">{l("لا يمكن حفظ التعديلات أثناء قفل الاعتماد.", "Edits cannot be saved while approved.")}</div>}
      </div>

      {/* Audio + waveform */}
      <div className="panel p-4">
        <audio
          ref={audioRef}
          controls
          src={`/api/media/stream/${track.id}`}
          className="w-full"
          preload="metadata"
          onTimeUpdate={(e) => setAudioTime((e.currentTarget as HTMLAudioElement).currentTime)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
        />
        <div className="mt-2">
          <Waveform trackId={track.id} progress={durationMs ? (audioTime * 1000) / durationMs : 0} height={46} bars={110} activeClass="bg-gold" inactiveClass="bg-line" onSeek={(r) => { const a = audioRef.current; if (a) { a.currentTime = r * (Number(track.duration_sec) || 0); setAudioTime(a.currentTime); } }} />
        </div>
        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-muted"><span dir="ltr">{formatDuration(audioTime, locale)}</span><span>{l("اضغط زر التشغيل بجانب أي مقطع للانتقال إلى بدايته", "Press the play button beside any segment to jump to its start")}</span><span dir="ltr">{formatDuration(track.duration_sec, locale)}</span></div>
      </div>

      {errors.length > 0 && (
        <div className="rounded-2xl border border-danger/30 bg-danger/10 p-4 text-xs leading-6 text-danger">
          <div className="mb-1 flex items-center gap-1.5 font-bold"><AlertTriangle size={15} /> {l("أخطاء تحقق", "Validation errors")}</div>
          <ul className="list-inside list-disc">{errors.map((er, i) => <li key={i}>{er}</li>)}</ul>
        </div>
      )}

      {/* Segments */}
      {!segments.length ? (
        <EmptyState
          icon={<Mic2 size={28} />}
          title={status ? l("لا توجد مقاطع في هذه المسودة", "This draft has no segments") : l("لا توجد كلمات لهذا التسجيل بعد", "No lyrics for this recording yet")}
          description={l("اضغط «توليد مسودة تلقائية» ليقوم النظام بإنشاء مسودة (قد تكون فارغة إن لم يتوفر نموذج النسخ الصوتي)، أو أضف المقاطع يدوياً وحدد أوقاتها.", "Choose “Generate draft” to let automation create a draft (it may be empty when speech recognition is unavailable), or add segments manually and set their timings.")}
          action={!locked ? <div className="flex flex-wrap justify-center gap-2"><Button onClick={generate} loading={generateBusy} icon={<Wand2 size={16} />}>{l("توليد مسودة", "Generate draft")}</Button><Button variant="secondary" onClick={() => addSegment()} icon={<Plus size={16} />}>{l("إنشاء يدوي", "Create manually")}</Button></div> : undefined}
        />
      ) : (
        <div className="space-y-3">
          {segments.map((seg, idx) => {
            const isActive = idx === activeSegIdx;
            return (
            <motion.div
              key={seg.id ?? `new-${idx}`}
              ref={(el) => { segRefs.current[idx] = el as HTMLDivElement | null; }}
              layout
              className={cn(
                "panel p-4 transition-shadow duration-200",
                idx === segments.length - 1 && "mb-2",
                isActive && "border-gold/80 bg-gold/[0.07] ring-2 ring-gold/30 shadow-lift"
              )}
            >
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <span className={cn("grid h-7 w-7 place-items-center rounded-xl font-display text-xs font-bold transition", isActive ? "bg-gold text-[#1b1407]" : "bg-brand/12 text-brand")}>{num(idx + 1, locale)}</span>
                {isActive && <Badge tone="gold">{l("قيد التشغيل", "Playing")}</Badge>}
                {seg.surah && seg.ayah ? <Badge tone="brand">{surahName(seg.surah) ? `${l("سورة", "Surah")} ${surahName(seg.surah)} • ` : ""}{l("آية", "Ayah")} {num(seg.ayah, locale)}</Badge> : null}
                {seg.chapter && <Badge tone="muted">{seg.chapter}{seg.hadith_number ? ` • ${l("حديث", "hadith")} ${num(seg.hadith_number, locale)}` : ""}</Badge>}
                {seg.confidence != null && <Badge tone={seg.confidence >= 0.75 ? "success" : seg.confidence >= 0.5 ? "gold" : "danger"}>{l("الثقة", "Confidence")} {num(Math.round(seg.confidence * 100), locale)}%</Badge>}
                {seg.source && <span className="text-[10px] text-muted">{seg.source}</span>}
                <span className="ms-auto text-[11px] tabular-nums text-muted ltr">{formatDuration(seg.start_ms / 1000, locale, true)} – {formatDuration(seg.end_ms / 1000, locale, true)}</span>
              </div>
              <textarea
                className={cn("input min-h-[64px] resize-y leading-8", seg.surah ? "font-quran text-[22px] leading-[2.1]" : "text-base")}
                value={seg.text}
                onChange={(e) => update(idx, { text: e.target.value })}
                maxLength={2000}
                disabled={locked}
                placeholder={l("نص المقطع…", "Segment text…")}
                rows={Math.max(1, Math.ceil((seg.text?.length || 20) / 90))}
              />
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <label className="text-[10px] font-bold text-muted">{l("البداية (مللي ثانية)", "Start (ms)")}</label>
                  <input type="number" step={50} className="input h-8 w-24 rounded-xl px-2 py-1 text-xs ltr" dir="ltr" value={seg.start_ms} disabled={locked} onChange={(e) => update(idx, { start_ms: parseInt(e.target.value || "0", 10) })} />
                </div>
                <div className="flex items-center gap-1.5">
                  <label className="text-[10px] font-bold text-muted">{l("النهاية (مللي ثانية)", "End (ms)")}</label>
                  <input type="number" step={50} className="input h-8 w-24 rounded-xl px-2 py-1 text-xs ltr" dir="ltr" value={seg.end_ms} disabled={locked} onChange={(e) => update(idx, { end_ms: parseInt(e.target.value || "0", 10) })} />
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" className="btn-icon h-8 w-8" onClick={() => playFrom(seg.start_ms, seg.end_ms)} title={l("تشغيل من بداية المقطع", "Play from segment start")} aria-label={l("تشغيل من بداية المقطع", "Play from segment start")}><Play size={14} className="fill-current" /></button>
                  {!locked && (
                    <>
                      <button type="button" className="btn-icon h-8 w-8 text-[10px] font-bold" onClick={() => nudge(idx, -250)} title={l("إزاحة للخلف 250 مللي ثانية", "Nudge back 250 ms")} aria-label={l("إزاحة للخلف", "Nudge back")}>−250</button>
                      <button type="button" className="btn-icon h-8 w-8 text-[10px] font-bold" onClick={() => nudge(idx, 250)} title={l("إزاحة للأمام 250 مللي ثانية", "Nudge forward 250 ms")} aria-label={l("إزاحة للأمام", "Nudge forward")}>+250</button>
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => splitSegment(idx)} title={l("تقسيم المقطع نصفين", "Split segment")} aria-label={l("تقسيم", "Split")}><Scissors size={14} /></button>
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => mergeNext(idx)} disabled={idx >= segments.length - 1} title={l("دمج مع المقطع التالي", "Merge with next")} aria-label={l("دمج مع التالي", "Merge next")}><Merge size={14} /></button>
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => reorder(idx, -1)} disabled={idx === 0} title={l("نقل النص إلى الخانة السابقة", "Move text to previous slot")} aria-label={l("تحريك لأعلى", "Move up")}><ArrowUp size={14} /></button>
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => reorder(idx, 1)} disabled={idx === segments.length - 1} title={l("نقل النص إلى الخانة التالية", "Move text to next slot")} aria-label={l("تحريك لأسفل", "Move down")}><ArrowDown size={14} /></button>
                      <button type="button" className="btn-icon h-8 w-8" onClick={() => addSegment(idx)} title={l("إدراج مقطع بعده", "Insert segment after")} aria-label={l("إدراج", "Insert")}><Plus size={14} /></button>
                      <button type="button" className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" onClick={() => remove(idx)} title={l("حذف المقطع", "Delete segment")} aria-label={l("حذف", "Delete")}><Trash2 size={14} /></button>
                    </>
                  )}
                </div>
              </div>
            </motion.div>
            );
          })}
          {!locked && (
            <div className="flex justify-center">
              <Button variant="secondary" onClick={() => addSegment()} icon={<Plus size={16} />}>{l("إضافة مقطع في النهاية", "Add segment at the end")}</Button>
            </div>
          )}
        </div>
      )}

      {/* Delete confirm */}
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title={l("حذف الكلمات المتزامنة", "Delete synchronized lyrics")} size="sm" footer={<><Button variant="secondary" onClick={() => setConfirmDelete(false)}>{t("cancel")}</Button><Button variant="danger" onClick={removeLyrics} loading={busy === "delete"} icon={<Trash2 size={15} />}>{l("تأكيد الحذف", "Confirm delete")}</Button></>}>
        <p className="text-sm leading-7 text-muted">{status === "APPROVED" ? l("الكلمات معتمدة ومضمّنة في الملف الرئيسي. حذفها سيزيلها من الرئيسي ويعيد توقيعه ويزيد الإصدار بمقدار 1، ثم يحذف المقاطع نهائياً.", "These lyrics are approved and embedded in the master. Deleting them removes them from the master, re-signs it, increments its version by 1, then permanently deletes the segments.") : l("ستُحذف مسودة الكلمات ومقاطعها نهائياً. لن يتأثر الملف الرئيسي أو الإصدار.", "The lyrics draft and its segments will be permanently deleted. The master and version are unaffected.")}</p>
      </Modal>
    </div>
  );
}

// ===========================================================================
// Corrections queue (staff)
// ===========================================================================
export function StaffCorrectionsQueue() {
  const { t, l, locale, to } = useI18n();
  const { toast } = useToast();
  const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState("PENDING");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(sp.get("open"));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await get(`/api/staff/corrections?status=${status}&page=${page}&per_page=10`));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [status, page, toast, locale]);
  useEffect(() => {
    load();
  }, [load]);

  const decide = async (c: any, action: "approve" | "reject") => {
    const note = (notes[c.id] || "").trim();
    if (action === "reject" && note.length < 2) return toast(l("اكتب ملاحظة الرفض (حرفان على الأقل) قبل الرفض.", "Enter a rejection note before rejecting."), "info");
    setBusy(`${action}-${c.id}`);
    try {
      const d = await post(`/api/staff/corrections/${c.id}/${action}`, { note: note || undefined });
      toast(action === "approve" ? l(`اعتُمد التصحيح وطُبّق على التسجيل — الإصدار الآن v${d.change?.version ?? "?"}${d.change?.bumped ? " (+1)" : " دون تغيير موقّع"}. أُشعر مقدّم الطلب.`, `Correction approved and applied — now v${d.change?.version ?? "?"}${d.change?.bumped ? " (+1)" : " (no signed change)"}. Submitter notified.`) : l("رُفض طلب التصحيح وأُشعر مقدّم الطلب بالملاحظة.", "Correction rejected and the submitter notified with the note."), "success");
      setNotes((n) => ({ ...n, [c.id]: "" }));
      setOpenId(null);
      load();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const items = data?.items || [];
  const counts = data?.counts || {};
  const tabs = [
    { id: "PENDING", label: l("معلّقة", "Pending"), count: counts.PENDING || 0 },
    { id: "APPROVED", label: l("معتمدة", "Approved"), count: counts.APPROVED || 0 },
    { id: "REJECTED", label: l("مرفوضة", "Rejected"), count: counts.REJECTED || 0 },
    { id: "ALL", label: t("all") },
  ];
  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold">{l("طلبات تصحيح البيانات الوصفية", "Metadata correction requests")}</h1>
        <p className="mt-1 max-w-3xl text-sm leading-7 text-muted">{l("راجع الحقول المقترحة مقابل البيانات الحالية والأدلة المرفقة. الاعتماد يطبّق الحقول على التسجيل، يعيد وسم الملف الرئيسي وتوقيعه ويزيد إصداره بمقدار 1 عند تغيّر البيانات الموقّعة، ويُشعر مقدّم الطلب. بيانات التواصل والأدلة مرئية لك فقط ولمقدّم الطلب.", "Review proposed fields against current data and evidence. Approval applies the fields to the track, re-tags and re-signs the master and increments its version by 1 when signed data changes, and notifies the submitter. Contact details and evidence are visible only to staff and the submitter.")}</p>
      </div>
      <Tabs tabs={tabs} value={status} onChange={(v) => { setStatus(v); setPage(1); setOpenId(null); }} />
      {loading && !data ? <PageLoader /> : !items.length ? (
        <EmptyState icon={<FileCheck2 size={28} />} title={l("لا توجد طلبات في هذه الحالة", "No requests with this status")} description={l("يرسل المستمعون والزوار طلبات التصحيح من صفحات التسجيلات.", "Listeners and visitors submit correction requests from recording pages.")} />
      ) : (
        <div className="space-y-3">
          {items.map((c: any) => {
            const open = openId === c.id;
            const cur = c.track_state?.current || {};
            return (
              <article key={c.id} className={cn("panel overflow-hidden", open && "border-gold/50")}>
                <button type="button" onClick={() => setOpenId(open ? null : c.id)} className="flex w-full flex-wrap items-center gap-3 p-4 text-start transition hover:bg-surface2/40">
                  <StatusBadge status={c.status} />
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-lg font-bold">{c.track?.title || l("تسجيل محذوف", "Deleted recording")}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-muted">
                      <span className="ltr">{c.id}</span>
                      <span>{c.submitter?.name || c.submitter?.email || l("زائر", "Guest")}{c.contact_email ? ` (${c.contact_email})` : ""}</span>
                      <span>{formatDateTime(c.created_at, locale)} • {timeAgo(c.created_at, locale)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.keys(c.proposed || {}).slice(0, 4).map((k) => <span key={k} className="rounded-full bg-gold/12 px-2 py-0.5 text-[10px] font-semibold text-gold">{l(PROP_LABELS_STAFF[k]?.[0] || k, PROP_LABELS_STAFF[k]?.[1] || k)}</span>)}
                    {Object.keys(c.proposed || {}).length > 4 && <span className="text-[10px] text-muted">+{Object.keys(c.proposed).length - 4}</span>}
                  </div>
                  {open ? <ArrowUp size={17} className="text-muted" /> : <ArrowDown size={17} className="text-muted" />}
                </button>
                <AnimatePresence>
                  {open && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden border-t border-line/70">
                      <div className="grid gap-5 p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                        <div className="space-y-4">
                          <div>
                            <div className="mb-2 text-xs font-bold text-muted">{l("الحقول المقترحة مقابل الحالية", "Proposed fields vs current")}</div>
                            <div className="space-y-2">
                              {Object.entries(c.proposed || {}).map(([k, v]) => (
                                <div key={k} className="grid gap-2 rounded-2xl border border-line/70 bg-bg/35 p-3 sm:grid-cols-2">
                                  <div>
                                    <div className="text-[10px] font-bold text-muted">{l("الحالي", "Current")} — {l(PROP_LABELS_STAFF[k]?.[0] || k, PROP_LABELS_STAFF[k]?.[1] || k)}</div>
                                    <div className="mt-1 break-words text-xs leading-6 text-ink/80">{cur[k] == null || cur[k] === "" || (Array.isArray(cur[k]) && !cur[k].length) ? "—" : typeof cur[k] === "object" ? <code className="block whitespace-pre-wrap font-mono text-[11px] ltr" dir="ltr">{JSON.stringify(cur[k])}</code> : String(cur[k])}</div>
                                  </div>
                                  <div className="rounded-xl bg-gold/[0.07] p-2.5 sm:-m-1">
                                    <div className="text-[10px] font-bold text-gold">{l("المقترح", "Proposed")}</div>
                                    <div className="mt-1 break-words text-xs leading-6 text-ink">{typeof v === "object" ? <code className="block whitespace-pre-wrap font-mono text-[11px] ltr" dir="ltr">{JSON.stringify(v, null, 1)}</code> : String(v) || "—"}</div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                          <div className="rounded-2xl bg-surface2/60 p-3.5">
                            <div className="text-xs font-bold text-muted">{l("سبب التصحيح", "Rationale")}</div>
                            <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-ink/85">{c.rationale}</p>
                            {c.evidence_text && <><div className="mt-3 text-xs font-bold text-muted">{l("نص الأدلة", "Evidence text")}</div><p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-ink/85">{c.evidence_text}</p></>}
                          </div>
                        </div>
                        <div className="space-y-4">
                          <div className="rounded-2xl border border-line/70 p-3.5 text-xs leading-6">
                            <div className="font-bold text-muted">{l("مقدّم الطلب والتواصل (للفريق فقط)", "Submitter & contact (staff only)")}</div>
                            <div className="mt-1.5 space-y-1">
                              <div>{c.submitter ? `${c.submitter.name} • ${c.submitter.email}` : l("زائر غير مسجل", "Guest visitor")}</div>
                              {c.contact_email && <div dir="ltr">{l("البريد", "Email")}: {c.contact_email}</div>}
                              {c.contact_phone && <div dir="ltr">{l("الهاتف", "Phone")}: {c.contact_phone}</div>}
                              {c.evidence_url && <a href={c.evidence_url} target="_blank" rel="noreferrer" className="btn-secondary btn-sm mt-2"><Download size={14} /> {l("تنزيل ملف الدليل", "Download evidence file")}{c.evidence?.filename ? ` — ${c.evidence.filename}` : ""}</a>}
                            </div>
                          </div>
                          {(c.events || []).length > 0 && (
                            <div>
                              <div className="mb-1.5 text-xs font-bold text-muted">{l("سجل الطلب", "Audit trail")}</div>
                              <ol className="space-y-1.5 border-s-2 border-line ps-3.5 text-xs">
                                {c.events.map((ev: any, i: number) => <li key={i}><span className="font-semibold">{ev.action}</span> • {ev.actor_label} <span className="text-muted">• {formatDateTime(ev.created_at, locale)}</span>{ev.note && <div className="text-muted">{ev.note}</div>}</li>)}
                              </ol>
                            </div>
                          )}
                          {c.status === "PENDING" ? (
                            <div className="rounded-2xl border border-line bg-surface2/40 p-3.5">
                              <label className="mb-1.5 block text-xs font-bold text-muted">{l("ملاحظة القرار (إلزامية للرفض، اختيارية للاعتماد)", "Decision note (required for rejection, optional for approval)")}</label>
                              <textarea value={notes[c.id] || ""} onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))} className="input min-h-[80px] text-sm" maxLength={2000} placeholder={l("سبب القرار الذي سيُرسل إلى مقدّم الطلب…", "The decision note sent to the submitter…")} />
                              <div className="mt-2.5 flex flex-wrap gap-2">
                                <Button size="sm" onClick={() => decide(c, "approve")} loading={busy === `approve-${c.id}`} disabled={!!busy} icon={<CheckCircle2 size={15} />}>{l("اعتماد وتطبيق التصحيح", "Approve & apply correction")}</Button>
                                <Button size="sm" variant="danger" onClick={() => decide(c, "reject")} loading={busy === `reject-${c.id}`} disabled={!!busy} icon={<XCircle size={15} />}>{l("رفض الطلب", "Reject request")}</Button>
                                {c.track && <Link to={to(`/staff/tracks?edit=${c.track.id}`)} className="btn-secondary btn-sm"><AudioLines size={14} /> {l("فتح التسجيل", "Open track")}</Link>}
                              </div>
                            </div>
                          ) : (
                            <div className={cn("rounded-2xl border p-3.5", c.status === "APPROVED" ? "border-success/30 bg-success/[0.06]" : "border-danger/30 bg-danger/[0.06]")}>
                              <div className="text-xs font-bold">{l("القرار", "Decision")}: <StatusBadge status={c.status} /></div>
                              {c.review_note && <p className="mt-1.5 whitespace-pre-wrap text-sm leading-7 text-ink/85">{c.review_note}</p>}
                              {c.reviewed_at && <div className="mt-1 text-[11px] text-muted">{formatDateTime(c.reviewed_at, locale)}</div>}
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </article>
            );
          })}
        </div>
      )}
      {data && data.pages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button>
          <span className="text-xs text-muted">{num(page, locale)} / {num(data.pages, locale)}</span>
          <Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button>
        </div>
      )}
    </div>
  );
}

const PROP_LABELS_STAFF: Record<string, [string, string]> = {
  title: ["العنوان", "Title"], genre_id: ["نوع التسجيل", "Recording type"], performer_ids: ["المؤدون", "Performers"], performer_names: ["المؤدون", "Performers"], place_id: ["مكان التسجيل", "Place"], place_name: ["مكان التسجيل", "Place"],
  maqamat: ["المقامات", "Maqamat"], lyricists: ["كاتب الكلمات", "Lyricist"], quran_refs: ["السور والآيات", "Quran sets"], riwaya_id: ["الرواية", "Riwaya"],
  hadith_book: ["كتاب الحديث", "Hadith book"], hadith_refs: ["فصول وأرقام الأحاديث", "Hadith sets"], recording_date: ["تاريخ التسجيل", "Recording date"],
  recording_year: ["سنة التسجيل", "Recording year"], custom_tags: ["الوسوم المخصصة", "Custom tags"],
};
