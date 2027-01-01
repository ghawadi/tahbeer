import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  BookMarked,
  Bug,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FolderKanban,
  GripVertical,
  KeyRound,
  ListPlus,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  UserCog,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useI18n } from "../../lib/i18n";
import { useStaffAuth, useToast } from "../../context/AppContexts";
import { del, errText, get, patch, post, put, qs, uploadWithProgress } from "../../lib/api";
import { formatBytes, formatDateTime, formatDuration, num, timeAgo, countPhrase, arCount } from "../../lib/format";
import { mergeBulkResponses, postInChunks, prettyJson } from "../../lib/staffUtils";
import { Avatar, Badge, Button, EmptyState, Field, Modal, PageLoader, Spinner, StatusBadge, Tabs, Toggle, cn } from "../../components/ui";
import {
  BulkActionBar,
  ColumnFilterRow,
  SelectAllCheckbox,
  SortableTh,
  applyColumnFilters,
  filterActive,
  parseDateFilter,
  useColumnFilters,
  useDebouncedValue,
  useTableSort,
  type ColumnFilterDef,
  type FilterCellDef,
} from "./StaffTable";

function AdminHeader({ title, desc, actions }: { title: string; desc?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-2xl font-bold">{title}</h1>
        {desc && <p className="mt-1 max-w-3xl text-sm leading-7 text-muted">{desc}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

function ErrorBanner({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertTriangle size={15} className="mt-1 shrink-0" /> {message}</p>;
}

// ===========================================================================
// Feedback
// ===========================================================================
export function StaffFeedbackPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await get(`/api/staff/feedback?status=${status}&page=${page}&per_page=20`));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [status, page, toast, locale]);
  useEffect(() => {
    load();
  }, [load]);

  const respond = async (f: any) => {
    const text = (responses[f.id] || "").trim();
    if (text.length < 2) return toast(l("اكتب نص الرد أولاً.", "Write a response first."), "info");
    setBusy(f.id);
    try {
      await post(`/api/staff/feedback/${f.id}/respond`, { response: text, status: statuses[f.id] || "RESOLVED" });
      toast(l("أُرسل الرد وأُشعر صاحب الملاحظة (داخل التطبيق أو بالبريد/الجوال للزوار).", "Response sent and the submitter notified (in-app, or email/SMS for guests)."), "success");
      setResponses((r) => ({ ...r, [f.id]: "" }));
      load();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const counts = data?.counts || {};
  const tabs = [
    { id: "ALL", label: t("all") },
    { id: "NEW", label: l("جديدة", "New"), count: counts.NEW || 0 },
    { id: "IN_REVIEW", label: l("قيد الدراسة", "In review"), count: counts.IN_REVIEW || 0 },
    { id: "RESOLVED", label: l("تم حلها", "Resolved"), count: counts.RESOLVED || 0 },
    { id: "CLOSED", label: l("مغلقة", "Closed"), count: counts.CLOSED || 0 },
  ];
  return (
    <div className="space-y-5">
      <AdminHeader title={l("الملاحظات والردود", "Feedback & responses")} desc={l("راجع ملاحظات المستمعين والزوار، وردّ عليها. يصل الرد للمستخدم المسجل كإشعار داخل التطبيق (وبريد/SMS حسب تفضيلاته)، وللزائر عبر بيانات التواصل التي أدخلها.", "Review listener and visitor feedback and respond. Registered users receive the response as an in-app notification (plus email/SMS per preferences); guests receive it through the contact details they provided.")} />
      <Tabs tabs={tabs} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
      {loading && !data ? <PageLoader /> : !(data?.items || []).length ? (
        <EmptyState icon={<MessageSquare size={28} />} title={l("لا توجد ملاحظات", "No feedback")} description={l("ستظهر هنا الملاحظات الواردة من صفحة الملاحظات.", "Feedback submitted from the public page appears here.")} />
      ) : (
        <div className="space-y-4">
          {data.items.map((f: any) => (
            <article key={f.id} className="panel p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn("grid h-8 w-8 place-items-center rounded-xl", f.kind === "issue" ? "bg-danger/12 text-danger" : "bg-gold/15 text-gold")}>{f.kind === "issue" ? <AlertTriangle size={15} /> : <Sparkles size={15} />}</span>
                    <h3 className="font-display text-lg font-bold">{f.title}</h3>
                    <StatusBadge status={f.status} />
                    <span className="text-[11px] text-muted">{formatDateTime(f.created_at, locale)} • {timeAgo(f.created_at, locale)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
                    <span>{f.user_id ? l(`مستخدم مسجل: ${f.submitter || f.user_id}`, `Registered user: ${f.submitter || f.user_id}`) : l("زائر", "Guest")}</span>
                    {f.contact_email && <span className="ltr">✉ {f.contact_email}</span>}
                    {f.contact_phone && <span className="ltr">☎ {f.contact_phone}</span>}
                    <span className="ltr">#{f.id}</span>
                  </div>
                </div>
              </div>
              <p className="mt-3 whitespace-pre-wrap rounded-2xl bg-surface2/60 p-3.5 text-sm leading-7 text-ink/85">{f.content}</p>
              {f.admin_response && (
                <div className="mt-3 rounded-2xl border border-brand/25 bg-brand/[0.06] p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-brand"><CheckCircle2 size={14} /> {l("الرد المرسل", "Sent response")}{f.responded_at ? ` • ${formatDateTime(f.responded_at, locale)}` : ""}</div>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-7 text-ink/85">{f.admin_response}</p>
                </div>
              )}
              <div className="mt-3 grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_170px_auto] sm:items-end">
                <label className="block">
                  <span className="label">{f.admin_response ? l("تحديث الرد", "Update response") : l("نص الرد", "Response text")}</span>
                  <textarea value={responses[f.id] || ""} onChange={(e) => setResponses((r) => ({ ...r, [f.id]: e.target.value }))} className="input min-h-[72px] text-sm" maxLength={4000} placeholder={l("اكتب رداً واضحاً ومفيداً…", "Write a clear, helpful response…")} />
                </label>
                <label className="block">
                  <span className="label">{l("الحالة بعد الرد", "Status after response")}</span>
                  <select value={statuses[f.id] || (f.status === "NEW" || f.status === "IN_REVIEW" ? "RESOLVED" : f.status)} onChange={(e) => setStatuses((s) => ({ ...s, [f.id]: e.target.value }))} className="input h-10 py-1.5 text-sm">
                    <option value="RESOLVED">{l("تم الحل", "Resolved")}</option>
                    <option value="IN_REVIEW">{l("قيد الدراسة", "In review")}</option>
                    <option value="CLOSED">{l("مغلق", "Closed")}</option>
                  </select>
                </label>
                <Button onClick={() => respond(f)} loading={busy === f.id} disabled={!String(responses[f.id] || "").trim()} icon={<SendIcon />}>{l("إرسال الرد", "Send response")}</Button>
              </div>
            </article>
          ))}
          {data.pages > 1 && (
            <div className="flex items-center justify-center gap-2">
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
function SendIcon() {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" /></svg>;
}

// ===========================================================================
// Curated sections
// ===========================================================================
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function SectionEditModal({ section, maxItems, onClose, onSaved }: { section: any | null; maxItems: number; onClose: () => void; onSaved: () => void }) {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [nameAr, setNameAr] = useState(section?.name_ar || "");
  const [nameEn, setNameEn] = useState(section?.name_en || "");
  const [descAr, setDescAr] = useState(section?.description_ar || "");
  const [descEn, setDescEn] = useState(section?.description_en || "");
  const [kind, setKind] = useState(section?.kind || "editors_picks");
  const [startsAt, setStartsAt] = useState(toLocalInput(section?.starts_at || null));
  const [endsAt, setEndsAt] = useState(toLocalInput(section?.ends_at || null));
  const [active, setActive] = useState(section ? !!section.is_active : true);
  const [position, setPosition] = useState(String(section?.position ?? 0));
  const [items, setItems] = useState<any[]>((section?.items || []).map((i: any) => ({ ...i })));
  const [tq, setTq] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    if (!tq.trim()) { setResults([]); return; }
    timerRef.current = window.setTimeout(async () => {
      setSearching(true);
      try {
        const d = await get(`/api/staff/tracks?status=READY&per_page=8&q=${encodeURIComponent(tq.trim())}`);
        setResults(d.items || []);
      } catch { setResults([]); } finally { setSearching(false); }
    }, 300);
    return () => { if (timerRef.current) window.clearTimeout(timerRef.current); };
  }, [tq]);

  const addTrack = (tr: any) => {
    if (items.some((i) => i.track_id === tr.id)) return;
    if (items.length >= maxItems) return toast(l(`الحد الأقصى ${countPhrase(maxItems, "ar", "recording")} للقسم.`, `Sections hold at most ${countPhrase(maxItems, "en", "recording")}.`), "info");
    setItems((prev) => [...prev, { track_id: tr.id, title: tr.title, artwork_url: tr.artwork_url, note_ar: "", note_en: "" }]);
    setTq(""); setResults([]);
  };
  const move = (i: number, d: -1 | 1) => setItems((prev) => { const j = i + d; if (j < 0 || j >= prev.length) return prev; const copy = [...prev]; [copy[i], copy[j]] = [copy[j], copy[i]]; return copy; });
  const updateNote = (i: number, key: "note_ar" | "note_en", val: string) => setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, [key]: val } : it)));

  const save = async () => {
    setError(null);
    if (!nameAr.trim()) return setError(l("اسم القسم بالعربية مطلوب.", "Arabic section name is required."));
    const payload: any = { name_ar: nameAr.trim(), name_en: nameEn.trim(), description_ar: descAr.trim(), description_en: descEn.trim(), kind, starts_at: fromLocalInput(startsAt), ends_at: fromLocalInput(endsAt), is_active: active, position: parseInt(position, 10) || 0, items: items.map((i) => ({ track_id: i.track_id, note_ar: i.note_ar || null, note_en: i.note_en || null })) };
    setBusy(true);
    try {
      if (section) await patch(`/api/staff/sections/${section.id}`, payload); else await post("/api/staff/sections", payload);
      toast(l("حُفظ القسم المنسّق.", "Curated section saved."), "success");
      onSaved(); onClose();
    } catch (e) { setError(errText(e, locale)); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={section ? l(`تعديل قسم «${section.name_ar}»`, `Edit section “${section.name_ar}”`) : l("قسم منسّق جديد", "New curated section")} size="xl" footer={<><Button variant="secondary" onClick={onClose}>{t("cancel")}</Button><Button onClick={save} loading={busy} icon={<Save size={16} />}>{t("save")}</Button></>}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <ErrorBanner message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الاسم بالعربية", "Arabic name")} required><input className="input" value={nameAr} onChange={(e) => setNameAr(e.target.value)} maxLength={120} /></Field>
            <Field label={l("الاسم بالإنجليزية", "English name")}><input className="input ltr" dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} maxLength={120} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الوصف بالعربية", "Arabic description")}><textarea className="input min-h-[76px]" value={descAr} onChange={(e) => setDescAr(e.target.value)} maxLength={1000} /></Field>
            <Field label={l("الوصف بالإنجليزية", "English description")}><textarea className="input min-h-[76px] ltr" dir="ltr" value={descEn} onChange={(e) => setDescEn(e.target.value)} maxLength={1000} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("نوع القسم", "Section kind")}>
              <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="editors_picks">{l("اختيارات المحررين", "Editors’ picks")}</option>
                <option value="hijri_seasonal">{l("موسم هجري", "Hijri seasonal")}</option>
                <option value="collection">{l("مجموعة", "Collection")}</option>
              </select>
            </Field>
            <Field label={l("الترتيب", "Position")}><input type="number" className="input" value={position} onChange={(e) => setPosition(e.target.value)} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("بداية نافذة التفعيل (اختياري)", "Activation window start (optional)")}><input type="datetime-local" className="input" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></Field>
            <Field label={l("نهاية نافذة التفعيل (اختياري)", "Activation window end (optional)")}><input type="datetime-local" className="input" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></Field>
          </div>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-line bg-bg/35 px-3.5 py-3 text-sm font-semibold">
            <span>{l("القسم مفعّل (يظهر في الرئيسية خلال نافذة التفعيل)", "Section active (shown on Home within its window)")}</span>
            <Toggle checked={active} onChange={setActive} label="active" />
          </label>
        </div>
        <div className="space-y-3">
          <div className="flex items-center justify-between"><h3 className="text-sm font-bold">{l("عناصر القسم بالترتيب", "Ordered section items")}</h3><span className="text-xs text-muted">{num(items.length, locale)} / {num(maxItems, locale)}</span></div>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
            <input value={tq} onChange={(e) => setTq(e.target.value)} className="input h-10 ps-9 text-sm" placeholder={l("ابحث عن تسجيل منشور لإضافته…", "Search a published recording to add…")} />
            {searching && <Spinner size={14} className="absolute end-3 top-1/2 -translate-y-1/2" />}
            {results.length > 0 && (
              <div className="panel absolute inset-x-0 top-[calc(100%+6px)] z-20 max-h-64 overflow-y-auto p-1.5 shadow-lift">
                {results.map((tr) => (
                  <button key={tr.id} type="button" onClick={() => addTrack(tr)} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-sm hover:bg-surface2">
                    <img src={tr.artwork_url} alt="" className="h-9 w-9 rounded-lg object-cover" />
                    <span className="min-w-0 flex-1"><span className="line-clamp-1 font-semibold">{tr.title}</span><span className="block text-[11px] text-muted">{(tr.performers || []).map((p: any) => p.name_ar).join("، ")}</span></span>
                    <Plus size={15} className="text-brand" />
                  </button>
                ))}
              </div>
            )}
          </div>
          {!items.length ? (
            <p className="rounded-2xl border border-dashed border-line bg-surface2/40 p-4 text-center text-xs text-muted">{l("لا عناصر بعد. ابحث عن تسجيلات منشورة وأضفها إلى القسم.", "No items yet. Search published recordings and add them.")}</p>
          ) : (
            <ul className="space-y-2">
              {items.map((it, i) => (
                <li key={it.track_id} className="rounded-2xl border border-line/70 bg-bg/35 p-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-brand/12 text-[11px] font-bold text-brand">{num(i + 1, locale)}</span>
                    {it.artwork_url && <img src={it.artwork_url} alt="" className="h-10 w-10 rounded-lg object-cover" />}
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-1 text-sm font-bold">{it.title}</div>
                      <div className="text-[10px] text-muted ltr">{it.track_id}</div>
                    </div>
                    <button type="button" className="btn-icon h-7 w-7" disabled={i === 0} onClick={() => move(i, -1)} aria-label={l("أعلى", "Up")}><ArrowUp size={13} /></button>
                    <button type="button" className="btn-icon h-7 w-7" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={l("أسفل", "Down")}><ArrowDown size={13} /></button>
                    <button type="button" className="btn-icon h-7 w-7 hover:border-danger/50 hover:text-danger" onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))} aria-label={t("delete")}><Trash2 size={13} /></button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input className="input h-8 rounded-xl px-2.5 py-1 text-xs" placeholder={l("ملاحظة المحرر (عربي، اختياري)", "Editor note (Arabic, optional)")} value={it.note_ar || ""} onChange={(e) => updateNote(i, "note_ar", e.target.value)} maxLength={300} />
                    <input className="input h-8 rounded-xl px-2.5 py-1 text-xs ltr" dir="ltr" placeholder={l("Editor note (English, optional)", "Editor note (English, optional)")} value={it.note_en || ""} onChange={(e) => updateNote(i, "note_en", e.target.value)} maxLength={300} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function StaffSectionsPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any | null | "new">(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await get("/api/staff/sections")); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [toast, locale]);
  useEffect(() => { load(); }, [load]);
  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try { await del(`/api/staff/sections/${deleteTarget.id}`); toast(l("حُذف القسم المنسّق.", "Curated section deleted."), "success"); setDeleteTarget(null); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(false); }
  };
  const now = new Date().toISOString();
  if (loading && !data) return <PageLoader />;
  const sections = data?.items || [];
  const kindLabels: Record<string, [string, string]> = { editors_picks: ["اختيارات المحررين", "Editors’ picks"], hijri_seasonal: ["موسم هجري", "Hijri seasonal"], collection: ["مجموعة", "Collection"] };
  return (
    <div className="space-y-5">
      <AdminHeader title={l("الأقسام المنسّقة", "Curated sections")} desc={l("أدر اختيارات المحررين والأقسام الموسمية الهجرية بنوافذ تفعيل وعناصر مرتبة (حتى 12 عنصراً للقسم). تظهر الأقسام المفعّلة ضمن نافذتها الزمنية فقط في الصفحة الرئيسية.", "Manage editors’ picks and Hijri seasonal sections with activation windows and ordered items (up to 12 per section). Only active sections within their window appear on the public home page.")} actions={<Button onClick={() => setEditing("new")} icon={<Plus size={16} />}>{l("قسم جديد", "New section")}</Button>} />
      {!sections.length ? <EmptyState icon={<FolderKanban size={28} />} title={l("لا توجد أقسام منسّقة", "No curated sections")} description={l("أنشئ أول قسم لجمع تسجيلات مختارة بعناية.", "Create your first section to group hand-picked recordings.")} action={<Button onClick={() => setEditing("new")} icon={<Plus size={16} />}>{l("قسم جديد", "New section")}</Button>} /> : (
        <div className="grid gap-4 lg:grid-cols-2">
          {sections.map((sec: any) => {
            const inWindow = (!sec.starts_at || sec.starts_at <= now) && (!sec.ends_at || sec.ends_at > now);
            return (
              <article key={sec.id} className={cn("panel p-5", sec.is_active && inWindow && "border-gold/40")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="brand">{l(...(kindLabels[sec.kind] || [sec.kind, sec.kind]))}</Badge>
                      {sec.is_active && inWindow ? <Badge tone="success">{l("نشط الآن", "Live now")}</Badge> : sec.is_active ? <Badge tone="gold">{l("مفعّل خارج النافذة", "Active outside window")}</Badge> : <Badge tone="muted">{l("معطّل", "Inactive")}</Badge>}
                      <span className="text-[11px] text-muted">{l("ترتيب", "order")} {num(sec.position, locale)}</span>
                    </div>
                    <h3 className="mt-1.5 font-display text-xl font-bold">{sec.name_ar}{sec.name_en ? <span className="ms-2 text-sm font-medium text-muted">{sec.name_en}</span> : null}</h3>
                    <p className="mt-1 text-xs leading-6 text-muted">{sec.description_ar}</p>
                    <div className="mt-2 text-[11px] text-muted">{sec.starts_at ? formatDateTime(sec.starts_at, locale) : l("بدون بداية", "No start")} ← {sec.ends_at ? formatDateTime(sec.ends_at, locale) : l("بدون نهاية", "No end")}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <button type="button" className="btn-icon h-9 w-9" onClick={() => setEditing(sec)} aria-label={t("edit")} title={t("edit")}><Edit3 size={15} /></button>
                    <button type="button" className="btn-icon h-9 w-9 hover:border-danger/50 hover:text-danger" onClick={() => setDeleteTarget(sec)} aria-label={t("delete")} title={t("delete")}><Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="mt-4">
                  <div className="mb-2 text-xs font-bold text-muted">{l(`العناصر (${num(sec.items.length, locale)} / ${num(data.max_items, locale)})`, `Items (${sec.items.length} / ${data.max_items})`)}</div>
                  {!sec.items.length ? <p className="rounded-xl bg-surface2/60 px-3 py-2 text-xs text-muted">{l("لا عناصر في هذا القسم.", "No items in this section.")}</p> : (
                    <ol className="space-y-1.5">
                      {sec.items.map((it: any, i: number) => (
                        <li key={it.track_id} className="flex items-center gap-2.5 rounded-xl border border-line/60 bg-bg/30 px-2.5 py-2 text-xs">
                          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-surface2 font-bold text-muted">{num(i + 1, locale)}</span>
                          {it.artwork_url && <img src={it.artwork_url} alt="" className="h-8 w-8 rounded-lg object-cover" />}
                          <span className="min-w-0 flex-1"><span className="line-clamp-1 font-semibold">{it.title}</span>{it.note_ar && <span className="line-clamp-1 text-[10px] text-muted">{it.note_ar}</span>}</span>
                          <StatusBadge status={it.status} staff />
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {editing && <SectionEditModal section={editing === "new" ? null : editing} maxItems={data?.max_items || 12} onClose={() => setEditing(null)} onSaved={load} />}
      <Modal open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title={l("حذف القسم المنسّق", "Delete curated section")} size="sm" footer={<><Button variant="secondary" onClick={() => setDeleteTarget(null)}>{t("cancel")}</Button><Button variant="danger" onClick={remove} loading={busy} icon={<Trash2 size={15} />}>{l("حذف القسم", "Delete section")}</Button></>}>
        <p className="text-sm leading-7 text-muted">{l(`سيُحذف قسم «${deleteTarget?.name_ar}» وعناصره المرتبطة، دون حذف التسجيلات نفسها.`, `The section “${deleteTarget?.name_ar}” and its item links will be deleted; recordings themselves are untouched.`)}</p>
      </Modal>
    </div>
  );
}

// ===========================================================================
// Genre taxonomy
// ===========================================================================
export function StaffTaxonomyPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<{ mode: "create" } | { mode: "edit"; item: any } | null>(null);
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [parentId, setParentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);

  const load = useCallback(async () => {
    try { const d = await get("/api/staff/taxonomy/genres"); setItems(d.items || []); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [toast, locale]);
  useEffect(() => { load(); }, [load]);

  const open = (m: { mode: "create" } | { mode: "edit"; item: any }) => {
    setModal(m); setError(null);
    if (m.mode === "edit") { setNameAr(m.item.name_ar); setNameEn(m.item.name_en || ""); setParentId(m.item.parent_id || ""); } else { setNameAr(""); setNameEn(""); setParentId(""); }
  };
  const save = async () => {
    if (!nameAr.trim()) return setError(l("الاسم العربي مطلوب.", "Arabic name is required."));
    setBusy(true); setError(null);
    try {
      const body = { name_ar: nameAr.trim(), name_en: nameEn.trim() || null, parent_id: parentId || null };
      if (modal?.mode === "edit") {
        const d = await patch(`/api/staff/taxonomy/genres/${modal.item.id}`, body);
        toast(d.resigned_tracks ? l(`حُدّث التصنيف وأُعيد توقيع ${arCount(d.resigned_tracks, "recording")} بسبب تغيير الاسم (الإصدار +1 لكل منها).`, `Genre updated; re-signed ${countPhrase(d.resigned_tracks, "en", "recording")} due to rename (+1 version each).`) : l("حُدّث التصنيف وأُعيد تحديث مسارات الأبناء وفهرس البحث.", "Genre updated; descendant paths and search index refreshed."), "success");
      } else {
        await post("/api/staff/taxonomy/genres", body);
        toast(l("أُنشئ التصنيف.", "Genre created."), "success");
      }
      setModal(null); load();
    } catch (e) { setError(errText(e, locale)); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try { await del(`/api/staff/taxonomy/genres/${deleteTarget.id}`); toast(l("حُذف التصنيف.", "Genre deleted."), "success"); setDeleteTarget(null); load(); } catch (e) { toast(errText(e, locale), "error"); setDeleteTarget(null); } finally { setBusy(false); }
  };

  const depthOf = (g: any) => (g.path_ar ? g.path_ar.split(" / ").length - 1 : 0);
  const roots = items.filter((g) => !g.parent_id);
  if (loading && !items.length) return <PageLoader />;
  return (
    <div className="space-y-5">
      <AdminHeader title={l("شجرة التصنيفات الصوتية", "Genre taxonomy")} desc={l("شجرة هرمية من الأعم إلى الأخص تقود نماذج الرفع والتصفية والبحث ووسوم النوع الصوتي في الملفات. تُمنع الأسماء المكررة والحركة تحت سليل وال حذف تصنيف له أبناء أو مستخدم. إعادة التسمية تُحدّث مسارات الأبناء وتُعيد وسم التسجيلات المباشرة.", "A broad-to-specific hierarchy driving upload forms, filters, search and embedded genre tags. Duplicate names, moves under a descendant and deleting a genre with children or usage are rejected. Renaming refreshes descendant paths and re-signs direct recordings.")} actions={<Button onClick={() => open({ mode: "create" })} icon={<Plus size={16} />}>{l("تصنيف جديد", "New genre")}</Button>} />
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {roots.map((root) => {
          const descendants = items.filter((g) => g.id !== root.id && (g.root_id === root.id));
          return (
            <section key={root.id} className="panel p-4">
              <div className="flex items-center justify-between gap-2 border-b border-line/60 pb-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><span className="font-display text-lg font-bold">{root.name_ar}</span><span className="text-[11px] text-muted ltr">{root.name_en}</span></div>
                  <div className="mt-0.5 text-[11px] text-muted">{l(`المسار: ${locale === "ar" ? root.path_ar || root.name_ar : root.path_en || root.name_en || root.name_ar}`, `Path: ${locale === "ar" ? root.path_ar || root.name_ar : root.path_en || root.name_en || root.name_ar}`)}</div>
                  <div className="mt-0.5 text-[11px] text-muted">{l(`مباشر: ${num(root.track_count, locale)} • أبناء: ${num(root.child_count, locale)}`, `Direct: ${root.track_count} • Children: ${root.child_count}`)}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button type="button" className="btn-icon h-8 w-8" onClick={() => open({ mode: "edit", item: root })} title={t("edit")} aria-label={t("edit")}><Edit3 size={14} /></button>
                  <button type="button" className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" onClick={() => setDeleteTarget(root)} title={t("delete")} aria-label={t("delete")}><Trash2 size={14} /></button>
                </div>
              </div>
              {descendants.length > 0 && (
                <ul className="mt-2 space-y-0.5">
                  {descendants.sort((a, b) => a.path_ar.localeCompare(b.path_ar, "ar")).map((g) => (
                    <li key={g.id} className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-[13px] hover:bg-surface2/60" style={{ paddingInlineStart: `${8 + depthOf(g) * 16}px` }}>
                      <div className="min-w-0">
                        <span className="font-semibold">{g.name_ar}</span>{g.name_en && <span className="ms-1.5 text-[11px] text-muted ltr">{g.name_en}</span>}
                        <span className="ms-1.5 rounded-full bg-surface2 px-1.5 text-[10px] text-muted">{num(g.track_count, locale)}</span>
                        <span className="mt-0.5 block text-[10px] text-muted">{l("المسار الكامل", "Full path")}: {locale === "ar" ? g.path_ar || g.name_ar : g.path_en || g.name_en || g.name_ar}</span>
                      </div>
                      <div className="flex shrink-0 gap-0.5">
                        <button type="button" className="btn-icon h-7 w-7" onClick={() => open({ mode: "edit", item: g })} title={t("edit")} aria-label={t("edit")}><Edit3 size={12} /></button>
                        <button type="button" className="btn-icon h-7 w-7 hover:border-danger/50 hover:text-danger" onClick={() => setDeleteTarget(g)} title={t("delete")} aria-label={t("delete")}><Trash2 size={12} /></button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {!descendants.length && <p className="mt-2 px-2 py-1 text-[11px] text-muted">{l("لا تصنيفات فرعية.", "No sub-genres.")}</p>}
            </section>
          );
        })}
      </div>
      <Modal open={!!modal} onClose={() => setModal(null)} title={modal?.mode === "edit" ? l(`تعديل «${modal.item.name_ar}»`, `Edit “${modal.item.name_ar}”`) : l("تصنيف صوتي جديد", "New genre")} size="md" footer={<><Button variant="secondary" onClick={() => setModal(null)}>{t("cancel")}</Button><Button onClick={save} loading={busy} icon={<Save size={16} />}>{t("save")}</Button></>}>
        <div className="space-y-4">
          <ErrorBanner message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الاسم بالعربية (فريد)", "Arabic name (unique)")} required><input className="input" value={nameAr} onChange={(e) => setNameAr(e.target.value)} maxLength={100} /></Field>
            <Field label={l("الاسم بالإنجليزية (اختياري)", "English name (optional)")}><input className="input ltr" dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} maxLength={100} /></Field>
          </div>
          <Field label={l("التصنيف الأب", "Parent genre")} hint={l("اتركه فارغاً ليكون التصنيف جذراً (نوع صوت رئيسي).", "Leave empty to make this a root (main audio type).")}>
            <select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">{l("بدون أب (جذر)", "No parent (root)")}</option>
              {items.filter((g) => !modal || modal.mode !== "edit" || (g.id !== modal.item.id && g.root_id !== modal.item.id && g.id !== modal.item.root_id)).map((g) => <option key={g.id} value={g.id}>{g.path_ar}</option>)}
            </select>
          </Field>
          {modal?.mode === "edit" && <p className="rounded-2xl bg-surface2/60 p-3 text-[11px] leading-6 text-muted">{l("تغيير الاسم يغيّر الوسم المضمّن للتسجيلات المصنفة مباشرة تحت هذا التصنيف، لذا يعيد النظام توقيعها ويزيد إصداراتها بمقدار 1. نقل التصنيف تحت فرع آخر يُحدّث مسارات الأبناء في البحث فقط دون إعادة توقيع.", "Changing the name changes the embedded genre of recordings directly classified here, so they are re-signed and their versions increment by 1. Moving the genre under another branch only refreshes descendant search paths without re-signing.")}</p>}
        </div>
      </Modal>
      <Modal open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title={l("حذف التصنيف", "Delete genre")} size="sm" footer={<><Button variant="secondary" onClick={() => setDeleteTarget(null)}>{t("cancel")}</Button><Button variant="danger" onClick={remove} loading={busy} icon={<Trash2 size={15} />}>{t("delete")}</Button></>}>
        <p className="text-sm leading-7 text-muted">{l(`سيُحذف التصنيف «${deleteTarget?.name_ar}». يُرفض الحذف تلقائياً إذا كان له تصنيفات فرعية أو تسجيلات تستخدمه.`, `Genre “${deleteTarget?.name_ar}” will be deleted. Deletion is rejected if it has children or is used by recordings.`)}</p>
      </Modal>
    </div>
  );
}

// ===========================================================================
// Performers admin
// ===========================================================================
export function StaffPerformersAdminPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [data, setData] = useState<any | null>(null);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any | null | "new">(null);
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({ role_label_ar: "", role_label_en: "", name_en: "" });
  const photoRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await get(`/api/staff/performers?q=${encodeURIComponent(q.trim())}`)); setSelected(new Set()); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [q, toast, locale]);
  useEffect(() => { load(); }, [load]);

  const open = (p: any | "new") => {
    setError(null);
    if (p === "new") { setEditing("new"); setForm({ name_ar: "", name_en: "", role_label_ar: "قارئ", role_label_en: "Reciter", bio_ar: "", bio_en: "" }); }
    else { setEditing(p); setForm({ name_ar: p.name_ar, name_en: p.name_en, role_label_ar: p.role_label_ar, role_label_en: p.role_label_en, bio_ar: p.bio_ar, bio_en: p.bio_en }); }
  };
  const save = async () => {
    setError(null);
    if (!String(form.name_ar || "").trim()) return setError(l("الاسم العربي مطلوب.", "Arabic name is required."));
    setBusy(true);
    try {
      if (editing === "new") { await post("/api/staff/performers", form); toast(l("أُضيف المؤدي.", "Performer created."), "success"); }
      else {
        const d = await patch(`/api/staff/performers/${(editing as any).id}`, form);
        toast(d.resigned_tracks ? l(`حُدّث المؤدي. تغيير الاسم أعاد توقيع ${arCount(d.resigned_tracks, "recording")} مع رفع الإصدار (+1).`, `Performer updated. Renaming re-signed ${countPhrase(d.resigned_tracks, "en", "recording")} and incremented the version (+1).`) : l("حُدّثت بيانات المؤدي.", "Performer updated."), "success");
      }
      setEditing(null); load();
    } catch (e) { setError(errText(e, locale)); } finally { setBusy(false); }
  };
  const uploadPhoto = async (file: File) => {
    if (!editing || editing === "new") return toast(l("احفظ المؤدي أولاً ثم ارفع الصورة.", "Save the performer first, then upload a photo."), "info");
    setBusy(true);
    try {
      const fd = new FormData(); fd.append("file", file);
      const d = await uploadWithProgress(`/api/staff/performers/${(editing as any).id}/photo`, fd);
      setEditing(d.performer);
      toast(l("حُدّثت صورة المؤدي (تُعرض في الدليل والملفات الشخصية).", "Performer photo updated (shown in directory and profiles)."), "success");
      load();
    } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(false); }
  };
  const removePhoto = async () => {
    if (!editing || editing === "new") return;
    setBusy(true);
    try { const d = await del(`/api/staff/performers/${(editing as any).id}/photo`); setEditing(d.performer); toast(l("أُزيلت الصورة.", "Photo removed."), "success"); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try { await del(`/api/staff/performers/${deleteTarget.id}`); toast(l("حُذف المؤدي.", "Performer deleted."), "success"); setDeleteTarget(null); load(); } catch (e) { toast(errText(e, locale), "error"); setDeleteTarget(null); } finally { setBusy(false); }
  };
  const items = data?.items || [];
  const letterOptions = useMemo(
    () => Array.from(new Set(items.map((p: any) => p.search_letter).filter(Boolean))).sort((a, b) => String(a).localeCompare(String(b), "ar")) as string[],
    [items],
  );
  const numberHint = l("أمثلة: 3 أو >3 أو >=3 أو <3 أو 1-5", "Examples: 3, >3, >=3, <3, 1-5");
  const performerFilterDefs: ColumnFilterDef<any>[] = [
    { key: "name", type: "text", label: l("تصفية بالمؤدي", "Filter by performer"), placeholder: l("الاسم", "Name"), values: (p) => [p.name_ar, p.name_en] },
    { key: "role", type: "text", label: l("تصفية بالدور", "Filter by role"), placeholder: l("الدور", "Role"), values: (p) => [p.role_label_ar, p.role_label_en] },
    {
      key: "letter",
      type: "select",
      label: l("تصفية بالحرف", "Filter by letter"),
      options: [{ value: "", label: l("كل الحروف", "All letters") }, ...letterOptions.map((x) => ({ value: String(x), label: String(x) }))],
      values: (p) => p.search_letter,
    },
    { key: "tracks", type: "number", label: l("تصفية بإجمالي التسجيلات", "Filter by total recordings"), placeholder: l("العدد ≥ 1", "Total ≥ 1"), title: numberHint, values: (p) => p.track_count },
    { key: "ready", type: "number", label: l("تصفية بالتسجيلات المنشورة", "Filter by published recordings"), placeholder: l("المنشور ≥ 1", "Published ≥ 1"), title: numberHint, values: (p) => p.ready_track_count },
  ];
  const { filters, setFilter, clear: clearFilters, filtered, activeCount } = useColumnFilters(items, performerFilterDefs, () => setSelected(new Set()));
  const { sortKey, order, toggleSort, sorted } = useTableSort(filtered, {
    name: (p: any) => p.name_ar,
    role: (p: any) => p.role_label_ar,
    letter: (p: any) => p.search_letter,
    tracks: (p: any) => p.track_count,
  }, "name", "asc");
  const selectedIds = Array.from(selected);
  const allSelected = sorted.length > 0 && sorted.every((p: any) => selected.has(p.id));
  const someSelected = selected.size > 0 && !allSelected;
  const bulkPerformers = async (action: "delete" | "update") => {
    const ids = Array.from(selected);
    if (!ids.length) return;
    if (action === "delete" && !window.confirm(l(`حذف ${countPhrase(ids.length, "ar", "performer")} غير المستخدمين؟`, `Delete ${countPhrase(ids.length, "en", "performer")} not used by recordings?`))) return;
    const fields = action === "update" ? Object.fromEntries(Object.entries(bulkForm).filter(([, v]) => v.trim())) : undefined;
    if (action === "update" && (!fields || !Object.keys(fields).length)) {
      toast(l("أدخل حقلاً واحداً على الأقل للتعديل.", "Enter at least one field to update."), "info");
      return;
    }
    setBulkBusy(`bulk-${action}`);
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/performers/bulk", ids, { action, fields }, 200));
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      toast(action === "delete"
        ? l(`حُذف ${countPhrase(d.deleted, "ar", "performer")}.${failed ? ` تُخطي ${num(failed, locale)} (مستخدم أو غير موجود).` : ""}`, `Deleted ${countPhrase(d.deleted, "en", "performer")}.${failed ? ` Skipped ${failed} (in use or missing).` : ""}`)
        : l(`حُدّث ${countPhrase(d.changed, "ar", "performer")}.`, `Updated ${countPhrase(d.changed, "en", "performer")}.`), failed && action === "delete" ? "info" : "success");
      setSelected(new Set()); setBulkOpen(false); setBulkForm({ role_label_ar: "", role_label_en: "", name_en: "" }); load();
    } catch (e) { toast(errText(e, locale), "error"); } finally { setBulkBusy(null); }
  };
  return (
    <div className="space-y-5">
      <AdminHeader title={l("إدارة المؤدين", "Performers")} desc={l("أدر الأسماء المعتمدة بالعربية والإنجليزية والأدوار والنبذ والصور. تغيير الاسم العربي حقل موقّع في الملفات الرئيسية، لذا يعيد النظام وسم جميع تسجيلات المؤدي وتوقيعها ويرفع إصداراتها بمقدار 1.", "Manage Arabic/English names, roles, bios and photos. The Arabic name is signed in masters, so renaming re-tags/re-signs every recording by this performer and increments versions by 1.")} actions={<><div className="relative"><Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => setQ(e.target.value)} className="input h-10 rounded-full ps-9 text-sm" placeholder={l("ابحث عن مؤدٍ…", "Search performers…")} /></div><Button onClick={() => open("new")} icon={<UserPlus size={16} />}>{l("مؤدٍ جديد", "New performer")}</Button></>} />
      <BulkActionBar count={selectedIds.length} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="secondary" onClick={() => setBulkOpen(true)} icon={<Edit3 size={14} />}>{l("تعديل الأدوار/الأسماء", "Edit roles/names")}</Button>
        <Button size="sm" variant="danger" onClick={() => bulkPerformers("delete")} loading={bulkBusy === "bulk-delete"} icon={<Trash2 size={14} />}>{l("حذف المحدد", "Delete selected")}</Button>
      </BulkActionBar>
      {loading && !data ? <PageLoader /> : !items.length ? <EmptyState icon={<Users size={28} />} title={l("لا يوجد مؤدون", "No performers")} /> : (
        <div className="panel overflow-x-auto">
          <table className="table-base min-w-[900px]">
            <thead><tr>
              <th className="w-8"><SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={(c) => setSelected(c ? new Set(sorted.map((p: any) => p.id)) : new Set())} label={l("تحديد الكل", "Select all")} /></th>
              <SortableTh label={l("المؤدي", "Performer")} sortKey="name" sort={sortKey} order={order} onSort={toggleSort} />
              <SortableTh label={l("الدور", "Role")} sortKey="role" sort={sortKey} order={order} onSort={toggleSort} />
              <SortableTh label={l("الحرف", "Letter")} sortKey="letter" sort={sortKey} order={order} onSort={toggleSort} />
              <SortableTh label={l("التسجيلات", "Recordings")} sortKey="tracks" sort={sortKey} order={order} onSort={toggleSort} />
              <th className="text-end">{l("إجراءات", "Actions")}</th>
            </tr>
            <ColumnFilterRow
              cells={[performerFilterDefs[0], performerFilterDefs[1], performerFilterDefs[2], [performerFilterDefs[3], performerFilterDefs[4]], null]}
              values={filters}
              onChange={setFilter}
              onClear={clearFilters}
              activeCount={activeCount}
            />
            </thead>
            <tbody>
              {!sorted.length && <tr><td colSpan={6} className="py-6 text-center text-sm text-muted">{l("لا يوجد مؤدون مطابقون لعوامل التصفية.", "No performers match the column filters.")}</td></tr>}
              {sorted.map((p: any) => (
                <tr key={p.id} className={cn("hover:bg-surface2/40", selected.has(p.id) && "bg-gold/[0.06]")}>
                  <td><input type="checkbox" className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]" checked={selected.has(p.id)} onChange={() => setSelected((prev) => { const n = new Set(prev); n.has(p.id) ? n.delete(p.id) : n.add(p.id); return n; })} aria-label={l("تحديد", "Select")} /></td>
                  <td><div className="flex items-center gap-3"><Avatar name={p.name_ar} photoUrl={p.photo_url} size={44} /><div><div className="font-bold">{p.name_ar}</div><div className="text-[11px] text-muted ltr">{p.name_en}</div></div></div></td>
                  <td><div className="text-xs font-semibold">{p.role_label_ar}</div><div className="text-[10px] text-muted ltr">{p.role_label_en}</div></td>
                  <td><span className="grid h-8 w-8 place-items-center rounded-xl bg-gold/15 font-display font-bold text-gold">{p.search_letter}</span></td>
                  <td className="text-xs">{l(`منشور: ${num(p.ready_track_count, locale)} من ${num(p.track_count, locale)}`, `Published: ${p.ready_track_count} of ${p.track_count}`)}</td>
                  <td className="text-end"><div className="flex justify-end gap-1"><button type="button" className="btn-icon h-8 w-8" onClick={() => open(p)} title={t("edit")} aria-label={t("edit")}><Edit3 size={14} /></button><button type="button" className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" onClick={() => setDeleteTarget(p)} disabled={p.track_count > 0} title={p.track_count > 0 ? l("مستخدم في تسجيلات", "Used by recordings") : l("حذف", "Delete")} aria-label={t("delete")}><Trash2 size={14} /></button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={bulkOpen} onClose={() => setBulkOpen(false)} title={l(`تعديل بيانات المحدد (${num(selectedIds.length, locale)})`, `Bulk edit selected (${selectedIds.length})`)} size="md" footer={<><Button variant="secondary" onClick={() => setBulkOpen(false)} disabled={!!bulkBusy}>{t("cancel")}</Button><Button onClick={() => bulkPerformers("update")} loading={bulkBusy === "bulk-update"} icon={<Save size={16} />}>{l("تطبيق التعديل", "Apply changes")}</Button></>}>
        <div className="space-y-4">
          <p className="text-xs leading-6 text-muted">{l("اترك أي حقل فارغاً لعدم تغييره. الاسم العربي مستثنى من التعديل الجماعي لأنه يعيد توقيع التسجيلات.", "Leave any field empty to keep it unchanged. Arabic names are excluded from bulk edit because renaming re-signs recordings.")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الدور بالعربية", "Role label (Arabic)")}><input className="input" value={bulkForm.role_label_ar} onChange={(e) => setBulkForm({ ...bulkForm, role_label_ar: e.target.value })} maxLength={80} /></Field>
            <Field label={l("الدور بالإنجليزية", "Role label (English)")}><input className="input ltr" dir="ltr" value={bulkForm.role_label_en} onChange={(e) => setBulkForm({ ...bulkForm, role_label_en: e.target.value })} maxLength={80} /></Field>
          </div>
          <Field label={l("الاسم بالإنجليزية", "English name")}><input className="input ltr" dir="ltr" value={bulkForm.name_en} onChange={(e) => setBulkForm({ ...bulkForm, name_en: e.target.value })} maxLength={160} /></Field>
        </div>
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? l("مؤدٍ جديد", "New performer") : l(`تعديل «${editing?.name_ar}»`, `Edit “${editing?.name_ar}”`)} size="lg" footer={<><Button variant="secondary" onClick={() => setEditing(null)}>{t("cancel")}</Button><Button onClick={save} loading={busy} icon={<Save size={16} />}>{t("save")}</Button></>}>
        <div className="space-y-4">
          <ErrorBanner message={error} />
          {editing !== "new" && editing && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line/70 bg-bg/35 p-3.5">
              <Avatar name={form.name_ar || editing.name_ar} photoUrl={(editing as any).photo_url} size={64} />
              <div className="min-w-0 flex-1"><div className="text-xs font-bold text-muted">{l("الصورة الشخصية (JPEG/PNG حتى 5 م.ب)", "Profile photo (JPEG/PNG up to 5 MB)")}</div><div className="mt-0.5 text-[11px] text-muted">{l("بيانات عرض فقط — لا تُضمَّن في الملفات الصوتية.", "Display-only platform data — never embedded in audio masters.")}</div></div>
              <input ref={photoRef} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadPhoto(f); e.target.value = ""; }} />
              <Button size="sm" variant="secondary" onClick={() => photoRef.current?.click()} disabled={busy} icon={<Plus size={14} />}>{l("رفع صورة", "Upload photo")}</Button>
              {(editing as any).photo_url && <Button size="sm" variant="ghost" className="text-danger" onClick={removePhoto} disabled={busy} icon={<Trash2 size={14} />}>{l("إزالة", "Remove")}</Button>}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الاسم بالعربية", "Arabic name")} required><input className="input" value={form.name_ar || ""} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} maxLength={160} /></Field>
            <Field label={l("الاسم بالإنجليزية", "English name")}><input className="input ltr" dir="ltr" value={form.name_en || ""} onChange={(e) => setForm({ ...form, name_en: e.target.value })} maxLength={160} /></Field>
            <Field label={l("الدور بالعربية", "Role label (Arabic)")}><input className="input" value={form.role_label_ar || ""} onChange={(e) => setForm({ ...form, role_label_ar: e.target.value })} maxLength={80} /></Field>
            <Field label={l("الدور بالإنجليزية", "Role label (English)")}><input className="input ltr" dir="ltr" value={form.role_label_en || ""} onChange={(e) => setForm({ ...form, role_label_en: e.target.value })} maxLength={80} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("نبذة بالعربية", "Bio (Arabic)")}><textarea className="input min-h-[120px]" value={form.bio_ar || ""} onChange={(e) => setForm({ ...form, bio_ar: e.target.value })} maxLength={3000} /></Field>
            <Field label={l("نبذة بالإنجليزية", "Bio (English)")}><textarea className="input min-h-[120px] ltr" dir="ltr" value={form.bio_en || ""} onChange={(e) => setForm({ ...form, bio_en: e.target.value })} maxLength={3000} /></Field>
          </div>
          {editing && editing !== "new" && form.name_ar !== (editing as any).name_ar && <p className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3 text-xs leading-6 text-gold">{l("تنبيه: تغيير الاسم العربي سيُعيد وسم جميع تسجيلات هذا المؤدي وتوقيعها ويزيد إصدار كل منها بمقدار 1.", "Note: changing the Arabic name will re-tag and re-sign every recording by this performer and increment each version by 1.")}</p>}
        </div>
      </Modal>
      <Modal open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title={l("حذف المؤدي", "Delete performer")} size="sm" footer={<><Button variant="secondary" onClick={() => setDeleteTarget(null)}>{t("cancel")}</Button><Button variant="danger" onClick={remove} loading={busy} icon={<Trash2 size={15} />}>{t("delete")}</Button></>}>
        <p className="text-sm leading-7 text-muted">{l(`سيُحذف المؤدي «${deleteTarget?.name_ar}» وصورته. لا يمكن حذف مؤدٍ له تسجيلات.`, `Performer “${deleteTarget?.name_ar}” and its photo will be deleted. Performers credited on recordings cannot be deleted.`)}</p>
      </Modal>
    </div>
  );
}

// ===========================================================================
// Places & location categories
// ===========================================================================
export function StaffPlacesAdminPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<any | null | "new">(null);
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deletePlace, setDeletePlace] = useState<any | null>(null);
  const [catName, setCatName] = useState("");
  const [catEn, setCatEn] = useState("");
  const [catEdit, setCatEdit] = useState<any | null>(null);
  const [q, setQ] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({ category_id: "", precision: "" });
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await get("/api/staff/places")); setSelected(new Set()); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [toast, locale]);
  useEffect(() => { load(); }, [load]);

  const open = (p: any | "new") => {
    setError(null);
    if (p === "new") { setEditing("new"); setForm({ name_ar: "", district_ar: "", city_ar: "", city_en: "", country_ar: "", country_en: "", latitude: "", longitude: "", precision: "approximate", category_id: "" }); }
    else { setEditing(p); setForm({ name_ar: p.name_ar, district_ar: p.district_ar || "", city_ar: p.city_ar, city_en: p.city_en || "", country_ar: p.country_ar, country_en: p.country_en || "", latitude: p.latitude ?? "", longitude: p.longitude ?? "", precision: p.precision || "approximate", category_id: p.category_id || "" }); }
  };
  const save = async () => {
    setError(null);
    if (!form.name_ar?.trim() || !form.city_ar?.trim() || !form.country_ar?.trim()) return setError(l("اسم المكان والمدينة والدولة حقول مطلوبة.", "Place name, city and country are required."));
    setBusy("place");
    const body: any = { ...form, latitude: form.latitude === "" ? null : Number(form.latitude), longitude: form.longitude === "" ? null : Number(form.longitude), category_id: form.category_id || null, district_ar: form.district_ar || null, city_en: form.city_en || null, country_en: form.country_en || null };
    try {
      if (editing === "new") { const d = await post("/api/staff/places", body); toast(l("أُضيف المكان.", "Place created."), "success"); }
      else { const d = await patch(`/api/staff/places/${(editing as any).id}`, body); toast(d.resigned_tracks ? l(`حُدّث المكان وأُعيد توقيع ${arCount(d.resigned_tracks, "recording")} مرتبط به (الإصدار +1 لكل منها).`, `Place updated; re-signed ${countPhrase(d.resigned_tracks, "en", "recording")} linked to it (+1 version each).`) : l("حُدّث المكان.", "Place updated."), "success"); }
      setEditing(null); load();
    } catch (e) { setError(errText(e, locale)); } finally { setBusy(null); }
  };
  const removePlace = async () => {
    if (!deletePlace) return;
    setBusy("delete");
    try { const d = await del(`/api/staff/places/${deletePlace.id}`); toast(l(`حُذف المكان وفُصل ${arCount(d.detached_tracks, "recording")} عنه؛ أُعيد توقيع ${arCount(d.resigned_tracks, "recording")} (+1). يمكن للفريق الآن إسناد أماكن جديدة لتلك التسجيلات.`, `Place deleted and ${countPhrase(d.detached_tracks, "en", "recording")} detached; ${countPhrase(d.resigned_tracks, "en", "recording")} re-signed (+1). Staff can now attach new places to those tracks.`), "success"); setDeletePlace(null); load(); } catch (e) { toast(errText(e, locale), "error"); setDeletePlace(null); } finally { setBusy(null); }
  };
  const addCategory = async () => {
    if (!catName.trim()) return;
    setBusy("cat");
    try { await post("/api/staff/location-categories", { name_ar: catName.trim(), name_en: catEn.trim() || null }); toast(l("أُضيفت فئة المكان.", "Location category created."), "success"); setCatName(""); setCatEn(""); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const saveCategory = async () => {
    if (!catEdit) return;
    setBusy("cat");
    try { const d = await patch(`/api/staff/location-categories/${catEdit.id}`, { name_ar: catEdit.name_ar, name_en: catEdit.name_en || null }); toast(d.resigned_tracks ? l(`حُدّثت الفئة وأُعيد توقيع ${arCount(d.resigned_tracks, "recording")} (+1).`, `Category updated; ${countPhrase(d.resigned_tracks, "en", "recording")} re-signed (+1).`) : l("حُدّثت الفئة.", "Category updated."), "success"); setCatEdit(null); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const removeCategory = async (c: any) => {
    if (!window.confirm(l(`حذف فئة المكان «${c.name_ar}»؟ يُرفض الحذف إذا كانت مستخدمة.`, `Delete location category “${c.name_ar}”? Deletion is rejected if in use.`))) return;
    setBusy("cat");
    try { await del(`/api/staff/location-categories/${c.id}`); toast(l("حُذفت الفئة.", "Category deleted."), "success"); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };

  const allPlaces = data?.items || [];
  const cats = data?.categories || [];
  const precLabel: Record<string, [string, string]> = { exact: ["دقيق", "Exact"], approximate: ["تقريبي", "Approximate"], city: ["على مستوى المدينة", "City-level"], region: ["على مستوى المنطقة", "Region-level"] };
  const numberHint = l("أمثلة: 3 أو >3 أو >=3 أو <3 أو 1-5", "Examples: 3, >3, >=3, <3, 1-5");
  const placeFilterDefs: ColumnFilterDef<any>[] = [
    { key: "place", type: "text", label: l("تصفية بالمكان", "Filter by place"), placeholder: l("المكان", "Place"), values: (p) => [p.name_ar, p.display_ar, p.display_en] },
    { key: "city", type: "text", label: l("تصفية بالمدينة أو الدولة", "Filter by city or country"), placeholder: l("المدينة/الدولة", "City / country"), values: (p) => [p.city_ar, p.city_en, p.country_ar, p.country_en] },
    {
      key: "category",
      type: "select",
      label: l("تصفية بالفئة", "Filter by category"),
      options: [{ value: "", label: l("كل الفئات", "All categories") }, { value: "__none__", label: l("بدون فئة", "No category") }, ...cats.map((c: any) => ({ value: c.id, label: c.name_ar }))],
      values: (p) => p.category_id || "__none__",
    },
    {
      key: "precision",
      type: "select",
      label: l("تصفية بدقة الموقع", "Filter by location precision"),
      options: [{ value: "", label: l("كل الدقات", "All precisions") }, ...Object.keys(precLabel).map((k) => ({ value: k, label: l(...precLabel[k]) }))],
      values: (p) => p.precision || "approximate",
    },
    { key: "coordinates", type: "text", label: l("تصفية بالإحداثيات", "Filter by coordinates"), placeholder: "24.46, 39.61", values: (p) => (p.latitude != null && p.longitude != null ? `${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)}` : "") },
    { key: "tracks", type: "number", label: l("تصفية بإجمالي التسجيلات", "Filter by total recordings"), placeholder: l("العدد ≥ 1", "Total ≥ 1"), title: numberHint, values: (p) => p.track_count },
    { key: "ready", type: "number", label: l("تصفية بالتسجيلات المنشورة", "Filter by published recordings"), placeholder: l("المنشور ≥ 1", "Published ≥ 1"), title: numberHint, values: (p) => p.ready_track_count },
  ];
  const [placeFilters, setPlaceFilters] = useState<Record<string, string>>({});
  useEffect(() => {
    setSelected(new Set());
  }, [q, catFilter]);
  const filteredPlaces = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return allPlaces;
    return allPlaces.filter((p: any) =>
      [p.name_ar, p.display_ar, p.display_en, p.city_ar, p.city_en, p.country_ar, p.country_en, p.category?.name_ar, p.category?.name_en].filter(Boolean).join(" ").toLowerCase().includes(needle),
    );
  }, [allPlaces, q]);
  const placeFilterValues: Record<string, string> = { ...placeFilters, category: catFilter };
  const columnFilteredPlaces = applyColumnFilters(filteredPlaces, placeFilterDefs, placeFilterValues);
  const placeActiveCount = placeFilterDefs.filter((def) => filterActive(def, placeFilterValues[def.key])).length;
  const changePlaceFilter = (key: string, value: string) => {
    setSelected(new Set());
    if (key === "category") setCatFilter(value);
    else setPlaceFilters((prev) => ({ ...prev, [key]: value }));
  };
  const clearPlaceFilters = () => {
    setSelected(new Set());
    setPlaceFilters({});
    setCatFilter("");
  };
  const { sortKey, order, toggleSort, sorted: places } = useTableSort(columnFilteredPlaces, {
    name: (p: any) => p.name_ar,
    city: (p: any) => p.city_ar,
    category: (p: any) => p.category?.name_ar || "",
    coordinates: (p: any) => (p.latitude != null ? Number(p.latitude) : -999),
    tracks: (p: any) => p.track_count,
  }, "name", "asc");
  const selectedIds = Array.from(selected);
  const allSelected = places.length > 0 && places.every((p: any) => selected.has(p.id));
  const someSelected = selected.size > 0 && !allSelected;
  const bulkPlaces = async (action: "delete" | "update") => {
    const ids = Array.from(selected);
    if (!ids.length) return;
    if (action === "delete" && !window.confirm(l(`حذف ${countPhrase(ids.length, "ar", "place")}؟ ستُفصل تسجيلاتها المرتبطة وتُعاد توقيعها مع رفع الإصدار لكل منها.`, `Delete ${countPhrase(ids.length, "en", "place")}? Linked recordings will be detached and re-signed with a version increment each.`))) return;
    const fields: Record<string, any> = {};
    if (action === "update") {
      if (bulkForm.category_id === "__clear__") fields.category_id = null;
      else if (bulkForm.category_id) fields.category_id = bulkForm.category_id;
      if (bulkForm.precision) fields.precision = bulkForm.precision;
      if (!Object.keys(fields).length) {
        toast(l("اختر فئة أو دقة للتعديل.", "Choose a category or precision to update."), "info");
        return;
      }
    }
    setBulkBusy(`bulk-${action}`);
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/places/bulk", ids, { action, fields: action === "update" ? fields : undefined }, 200));
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      toast(action === "delete"
        ? l(`حُذف ${countPhrase(d.deleted, "ar", "place")} وفُصل ${countPhrase(d.detached_tracks, "ar", "recording")}؛ أُعيد توقيع ${countPhrase(d.resigned_tracks, "ar", "recording")}.${failed ? ` فشل ${num(failed, locale)}.` : ""}`, `Deleted ${countPhrase(d.deleted, "en", "place")}, detached ${countPhrase(d.detached_tracks, "en", "recording")} and re-signed ${countPhrase(d.resigned_tracks, "en", "recording")}.${failed ? ` ${failed} failed.` : ""}`)
        : l(`حُدّث ${countPhrase(d.changed, "ar", "place")}؛ أُعيد توقيع ${countPhrase(d.resigned_tracks, "ar", "recording")}.`, `Updated ${countPhrase(d.changed, "en", "place")}; re-signed ${countPhrase(d.resigned_tracks, "en", "recording")}.`), failed ? "info" : "success");
      setSelected(new Set()); setBulkOpen(false); setBulkForm({ category_id: "", precision: "" }); load();
    } catch (e) { toast(errText(e, locale), "error"); } finally { setBulkBusy(null); }
  };
  if (loading && !data) return <PageLoader />;
  return (
    <div className="space-y-6">
      <AdminHeader title={l("أماكن التسجيل وفئات المواقع", "Recording places & location categories")} desc={l("أدر الأماكن بإحداثياتها ودقتها وفئتها، وفئات المواقع. تعديل اسم المكان أو مدينته أو دولته أو إحداثياته أو فئته يعيد توقيع التسجيلات المرتبطة به ويزيد إصداراتها بمقدار 1. حذف مكان يفصل تسجيلاته (مكان غير معروف) ويعيد توقيعها، ويمكن إسناد أماكن جديدة لها لاحقاً.", "Manage places with coordinates, precision and category, plus location categories. Editing a place’s name, city, country, coordinates or category re-signs linked recordings (+1 version). Deleting a place detaches its recordings (unknown place) and re-signs them; new places can be attached later.")} actions={<Button onClick={() => open("new")} icon={<Plus size={16} />}>{l("مكان جديد", "New place")}</Button>} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} className="input h-10 rounded-full ps-9 text-sm" placeholder={l("ابحث بالاسم أو المدينة أو الدولة أو الفئة…", "Search name, city, country or category…")} />
        </div>
        <select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
          <option value="">{l("كل الفئات", "All categories")}</option>
          <option value="__none__">{l("بدون فئة", "No category")}</option>
          {cats.map((c: any) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
        </select>
      </div>
      <BulkActionBar count={selectedIds.length} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="secondary" onClick={() => setBulkOpen(true)} icon={<Edit3 size={14} />}>{l("تعديل الفئة/الدقة", "Edit category/precision")}</Button>
        <Button size="sm" variant="danger" onClick={() => bulkPlaces("delete")} loading={bulkBusy === "bulk-delete"} icon={<Trash2 size={14} />}>{l("حذف المحدد وفصل تسجيلاته", "Delete selected & detach tracks")}</Button>
      </BulkActionBar>
      {!allPlaces.length ? <EmptyState icon={<MapPin size={28} />} title={l("لا توجد أماكن تسجيل", "No recording places")} /> : (
        <div className="panel overflow-x-auto">
          <table className="table-base min-w-[1060px]">
            <thead><tr>
              <th className="w-8"><SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={(c) => setSelected(c ? new Set(places.map((p: any) => p.id)) : new Set())} label={l("تحديد الكل", "Select all")} /></th>
              <SortableTh label={l("المكان", "Place")} sortKey="name" sort={sortKey} order={order} onSort={toggleSort} />
              <SortableTh label={l("المدينة", "City")} sortKey="city" sort={sortKey} order={order} onSort={toggleSort} />
              <SortableTh label={l("الفئة", "Category")} sortKey="category" sort={sortKey} order={order} onSort={toggleSort} />
              <SortableTh label={l("الإحداثيات والدقة", "Coordinates & precision")} sortKey="coordinates" sort={sortKey} order={order} onSort={toggleSort} />
              <SortableTh label={l("التسجيلات", "Recordings")} sortKey="tracks" sort={sortKey} order={order} onSort={toggleSort} />
              <th className="text-end">{l("إجراءات", "Actions")}</th>
            </tr>
            <ColumnFilterRow
              cells={[placeFilterDefs[0], placeFilterDefs[1], placeFilterDefs[2], [placeFilterDefs[3], placeFilterDefs[4]], [placeFilterDefs[5], placeFilterDefs[6]], null]}
              values={placeFilterValues}
              onChange={changePlaceFilter}
              onClear={clearPlaceFilters}
              activeCount={placeActiveCount}
            />
            </thead>
            <tbody>
              {!places.length && <tr><td colSpan={7} className="py-6 text-center text-sm text-muted">{l("لا توجد أماكن مطابقة لعوامل التصفية.", "No places match the column filters.")}</td></tr>}
              {places.map((p: any) => (
                <tr key={p.id} className={cn("hover:bg-surface2/40", selected.has(p.id) && "bg-gold/[0.06]")}>
                  <td><input type="checkbox" className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]" checked={selected.has(p.id)} onChange={() => setSelected((prev) => { const n = new Set(prev); n.has(p.id) ? n.delete(p.id) : n.add(p.id); return n; })} aria-label={l("تحديد", "Select")} /></td>
                  <td><div className="font-bold">{p.name_ar}</div><div className="text-[11px] text-muted">{p.display_ar}</div><div className="text-[10px] text-muted ltr">{p.display_en}</div></td>
                  <td className="text-xs">{p.city_ar}<div className="text-[10px] text-muted">{p.country_ar}</div></td>
                  <td className="text-xs">{p.category ? p.category.name_ar : <span className="text-muted">—</span>}</td>
                  <td className="text-xs">{p.latitude != null && p.longitude != null ? <span className="font-mono text-[11px] ltr">{Number(p.latitude).toFixed(4)}, {Number(p.longitude).toFixed(4)}</span> : <span className="text-muted">{l("بدون إحداثيات", "No coordinates")}</span>}<div className="text-[10px] text-muted">{l(...(precLabel[p.precision] || [p.precision, p.precision]))}</div></td>
                  <td className="text-xs">{l(`منشور: ${num(p.ready_track_count, locale)} من ${num(p.track_count, locale)}`, `Published: ${p.ready_track_count} of ${p.track_count}`)}</td>
                  <td className="text-end"><div className="flex justify-end gap-1"><button type="button" className="btn-icon h-8 w-8" onClick={() => open(p)} title={t("edit")} aria-label={t("edit")}><Edit3 size={14} /></button><button type="button" className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" onClick={() => setDeletePlace(p)} title={t("delete")} aria-label={t("delete")}><Trash2 size={14} /></button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={bulkOpen} onClose={() => setBulkOpen(false)} title={l(`تعديل بيانات المحدد (${num(selectedIds.length, locale)})`, `Bulk edit selected (${selectedIds.length})`)} size="md" footer={<><Button variant="secondary" onClick={() => setBulkOpen(false)} disabled={!!bulkBusy}>{t("cancel")}</Button><Button onClick={() => bulkPlaces("update")} loading={bulkBusy === "bulk-update"} icon={<Save size={16} />}>{l("تطبيق التعديل", "Apply changes")}</Button></>}>
        <div className="space-y-4">
          <p className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3 text-xs leading-6 text-gold">{l("أي تغيير في الفئة أو الدقة يعيد وسم التسجيلات المرتبطة وتوقيعها ويزيد إصداراتها بمقدار 1.", "Any category or precision change re-tags and re-signs linked recordings and increments their versions by 1.")}</p>
          <Field label={l("فئة المكان", "Location category")}>
            <select className="input" value={bulkForm.category_id} onChange={(e) => setBulkForm({ ...bulkForm, category_id: e.target.value })}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              <option value="__clear__">{l("بدون فئة", "No category")}</option>
              {cats.map((c: any) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}
            </select>
          </Field>
          <Field label={l("دقة الموقع", "Location precision")}>
            <select className="input" value={bulkForm.precision} onChange={(e) => setBulkForm({ ...bulkForm, precision: e.target.value })}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              {(Object.keys(precLabel) as string[]).map((k) => <option key={k} value={k}>{l(...precLabel[k])}</option>)}
            </select>
          </Field>
        </div>
      </Modal>

      <section className="panel p-5">
        <h2 className="font-display text-lg font-bold">{l("فئات المواقع", "Location categories")}</h2>
        <p className="mt-1 text-xs leading-6 text-muted">{l("فئة المكان حقل مضمّن منفصل عن اسم المدينة (مثل «الحرمين الشريفين» أو «مساجد تاريخية»). تغيير اسمها يعيد توقيع التسجيلات التي تحملها.", "The location category is an embedded field distinct from the city (e.g. “The Two Holy Mosques” or “Historic Mosques”). Renaming re-signs recordings carrying it.")}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {cats.map((c: any) => (
            <div key={c.id} className="rounded-2xl border border-line/70 bg-bg/35 p-3">
              {catEdit?.id === c.id ? (
                <div className="space-y-2">
                  <input className="input h-9 py-1.5 text-sm" value={catEdit.name_ar} onChange={(e) => setCatEdit({ ...catEdit, name_ar: e.target.value })} placeholder={l("الاسم العربي", "Arabic name")} />
                  <input className="input h-9 py-1.5 text-sm ltr" dir="ltr" value={catEdit.name_en || ""} onChange={(e) => setCatEdit({ ...catEdit, name_en: e.target.value })} placeholder="English name" />
                  <div className="flex gap-2"><Button size="sm" onClick={saveCategory} loading={busy === "cat"} icon={<Save size={13} />}>{t("save")}</Button><Button size="sm" variant="ghost" onClick={() => setCatEdit(null)}>{t("cancel")}</Button></div>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="font-bold">{c.name_ar}</div><div className="text-[11px] text-muted ltr">{c.name_en}</div><div className="mt-1 text-[11px] text-muted">{l(`${countPhrase(c.place_count, "ar", "place")} • ${countPhrase(c.track_count, "ar", "recording")}`, `${countPhrase(c.place_count, "en", "place")} • ${countPhrase(c.track_count, "en", "recording")}`)}</div></div>
                    <div className="flex shrink-0 gap-1"><button type="button" className="btn-icon h-7 w-7" onClick={() => setCatEdit({ ...c })} title={t("edit")} aria-label={t("edit")}><Edit3 size={12} /></button><button type="button" className="btn-icon h-7 w-7 hover:border-danger/50 hover:text-danger" onClick={() => removeCategory(c)} disabled={c.place_count > 0 || c.track_count > 0} title={c.place_count > 0 || c.track_count > 0 ? l("مستخدمة", "In use") : t("delete")} aria-label={t("delete")}><Trash2 size={12} /></button></div>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-2 rounded-2xl border border-line/70 bg-bg/35 p-3">
          <label className="min-w-[160px] flex-1"><span className="mb-1 block text-[10px] font-bold text-muted">{l("فئة جديدة — الاسم العربي", "New category — Arabic name")}</span><input className="input h-9 py-1.5 text-sm" value={catName} onChange={(e) => setCatName(e.target.value)} /></label>
          <label className="min-w-[150px] flex-1"><span className="mb-1 block text-[10px] font-bold text-muted">{l("الاسم الإنجليزي (اختياري)", "English name (optional)")}</span><input className="input h-9 py-1.5 text-sm ltr" dir="ltr" value={catEn} onChange={(e) => setCatEn(e.target.value)} /></label>
          <Button size="sm" variant="secondary" className="h-9" onClick={addCategory} loading={busy === "cat"} disabled={!catName.trim()} icon={<Plus size={14} />}>{l("إضافة الفئة", "Add category")}</Button>
        </div>
      </section>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === "new" ? l("مكان تسجيل جديد", "New recording place") : l(`تعديل «${editing?.name_ar}»`, `Edit “${editing?.name_ar}”`)} size="lg" footer={<><Button variant="secondary" onClick={() => setEditing(null)}>{t("cancel")}</Button><Button onClick={save} loading={busy === "place"} icon={<Save size={16} />}>{t("save")}</Button></>}>
        <div className="space-y-4">
          <ErrorBanner message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("اسم المكان", "Place name")} required><input className="input" value={form.name_ar || ""} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} /></Field>
            <Field label={l("الحي / المنطقة (اختياري)", "District (optional)")}><input className="input" value={form.district_ar || ""} onChange={(e) => setForm({ ...form, district_ar: e.target.value })} /></Field>
            <Field label={l("المدينة (عربي)", "City (Arabic)")} required><input className="input" value={form.city_ar || ""} onChange={(e) => setForm({ ...form, city_ar: e.target.value })} /></Field>
            <Field label={l("المدينة (إنجليزي)", "City (English)")}><input className="input ltr" dir="ltr" value={form.city_en || ""} onChange={(e) => setForm({ ...form, city_en: e.target.value })} /></Field>
            <Field label={l("الدولة (عربي)", "Country (Arabic)")} required><input className="input" value={form.country_ar || ""} onChange={(e) => setForm({ ...form, country_ar: e.target.value })} /></Field>
            <Field label={l("الدولة (إنجليزي)", "Country (English)")}><input className="input ltr" dir="ltr" value={form.country_en || ""} onChange={(e) => setForm({ ...form, country_en: e.target.value })} /></Field>
            <Field label={l("خط العرض", "Latitude")}><input type="number" step="0.000001" className="input ltr" dir="ltr" value={form.latitude ?? ""} onChange={(e) => setForm({ ...form, latitude: e.target.value })} placeholder="24.4686" /></Field>
            <Field label={l("خط الطول", "Longitude")}><input type="number" step="0.000001" className="input ltr" dir="ltr" value={form.longitude ?? ""} onChange={(e) => setForm({ ...form, longitude: e.target.value })} placeholder="39.6142" /></Field>
            <Field label={l("دقة الموقع", "Location precision")}><select className="input" value={form.precision || "approximate"} onChange={(e) => setForm({ ...form, precision: e.target.value })}>{(Object.keys(precLabel) as string[]).map((k) => <option key={k} value={k}>{l(...precLabel[k])}</option>)}</select></Field>
            <Field label={l("فئة المكان", "Location category")}><select className="input" value={form.category_id || ""} onChange={(e) => setForm({ ...form, category_id: e.target.value })}><option value="">{l("بدون فئة", "No category")}</option>{cats.map((c: any) => <option key={c.id} value={c.id}>{c.name_ar}</option>)}</select></Field>
          </div>
          {editing && editing !== "new" && <p className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3 text-xs leading-6 text-gold">{l("أي تغيير في هذه الحقول يعيد وسم التسجيلات المرتبطة بهذا المكان وتوقيعها ويزيد إصداراتها بمقدار 1.", "Any change here re-tags and re-signs recordings linked to this place and increments their versions by 1.")}</p>}
        </div>
      </Modal>
      <Modal open={!!deletePlace} onClose={() => setDeletePlace(null)} title={l("حذف مكان التسجيل", "Delete recording place")} size="md" footer={<><Button variant="secondary" onClick={() => setDeletePlace(null)}>{t("cancel")}</Button><Button variant="danger" onClick={removePlace} loading={busy === "delete"} icon={<Trash2 size={15} />}>{l("حذف المكان وفصل تسجيلاته", "Delete place & detach recordings")}</Button></>}>
        <p className="text-sm leading-7 text-muted">{l(`سيُحذف «${deletePlace?.name_ar}». ستصبح تسجيلاته المرتبطة (${num(deletePlace?.track_count || 0, locale)}) بلا مكان معروف، وسيُعاد وسم الرئيسية منها وتوقيعها مع زيادة الإصدار بمقدار 1 (بما في ذلك إزالة رابط الموقع وفئة المكان). يمكن إسناد أماكن جديدة لتلك التسجيلات لاحقاً من إدارة التسجيلات.`, `“${deletePlace?.name_ar}” will be deleted. Its linked recordings (${deletePlace?.track_count || 0}) become unknown-place, and their masters are re-tagged and re-signed with +1 version (also clearing the location link and category). New places can be attached later from Track management.`)}</p>
      </Modal>
    </div>
  );
}

// ===========================================================================
// Users, roles & safeguards
// ===========================================================================
function DevLinksPanel({ links, onClose }: { links: Record<string, string | null> | null; onClose: () => void }) {
  const { l } = useI18n();
  const { toast } = useToast();
  if (!links) return null;
  const entries = Object.entries(links).filter(([, v]) => !!v) as [string, string][];
  if (!entries.length) return null;
  return (
    <div className="panel border-gold/40 bg-gold/[0.05] p-4 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-gold"><KeyRound size={15} /> {l("روابط تُعرض مرة واحدة (بريد في وضع السجل / روابط تطوير)", "One-time links (email log mode / development links)")}</div>
        <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-gold/15" aria-label="close"><X size={14} /></button>
      </div>
      <p className="mt-1 leading-6 text-muted">{l("عندما لا يُضبط خادم SMTP تُسجَّل الرسائل ولا تُرسل فعلياً؛ تعرض المنصة الروابط هنا للمسؤول فقط. اضبط متغيرات SMTP في الإنتاج لإرسالها بالبريد.", "When no SMTP server is configured, messages are logged rather than sent; links are shown here to the administrator only. Configure SMTP in production for real delivery.")}</p>
      <ul className="mt-2 space-y-1.5">
        {entries.map(([k, v]) => (
          <li key={k} className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2">
            <span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-bold text-gold">{k}</span>
            <a href={v} target="_blank" rel="noreferrer" className="min-w-0 flex-1 break-all font-mono text-[10px] text-brand hover:underline ltr">{v}</a>
            <button type="button" className="btn-icon h-7 w-7" onClick={() => { navigator.clipboard?.writeText(v).then(() => toast(l("نُسخ الرابط.", "Link copied."), "success")).catch(() => undefined); }} aria-label={l("نسخ", "Copy")}><Copy size={12} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StaffUsersPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<{ mode: "create" } | { mode: "edit"; user: any } | null>(null);
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [devLinks, setDevLinks] = useState<Record<string, string | null> | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [sort, setSort] = useState("");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [selectingAll, setSelectingAll] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({ role: "", locale: "" });
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const debouncedFilters = useDebouncedValue(filters, 300);
  const debouncedQ = useDebouncedValue(q, 300);

  // Filter criteria (search, role, column filters) — changing any of them clears the selection.
  const filterParams = useMemo(() => {
    const f = debouncedFilters;
    const params: Record<string, any> = {
      q: debouncedQ.trim(),
      role,
      name: (f.name || "").trim(),
      locale: f.locale || "",
      email: f.email || "",
      uploads: (f.uploads || "").trim(),
      corrections: (f.corrections || "").trim(),
    };
    const range = parseDateFilter(f.created || "");
    if (range?.from) params.created_from = range.from.toISOString();
    if (range?.to) params.created_to = range.to.toISOString();
    return params;
  }, [debouncedQ, role, debouncedFilters]);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await get(`/api/staff/users${qs({ ...filterParams, page, per_page: 20, sort, order })}`)); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [filterParams, page, sort, order, toast, locale]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setSelected(new Set()); }, [filterParams]);

  const open = (m: { mode: "create" } | { mode: "edit"; user: any }) => {
    setError(null); setModal(m);
    if (m.mode === "create") setForm({ email: "", name: "", role: "REGISTERED", locale: "ar", password: "" });
    else setForm({ name: m.user.name, role: m.user.role, locale: m.user.locale, phone: m.user.phone || "" });
  };
  const save = async () => {
    setError(null); setBusy("save");
    try {
      if (modal?.mode === "create") {
        const d = await post("/api/staff/users", { email: form.email?.trim(), name: form.name?.trim(), role: form.role, locale: form.locale, password: form.password || "" });
        toast(l("أُنشئ المستخدم وأُرسلت الدعوة (أو الرابط في وضع السجل).", "User created and invitation sent (or link shown in log mode)."), "success");
        if (d.dev_links) setDevLinks(d.dev_links);
      } else if (modal?.mode === "edit") {
        const d = await patch(`/api/staff/users/${modal.user.id}`, { name: form.name?.trim(), role: form.role, locale: form.locale, phone: form.phone || null });
        toast(d.role_changed ? l("حُدّث المستخدم وتغيّر دوره؛ أُلغيت جميع جلساته ليعيد الدخول بالصلاحيات الجديدة.", "User updated and role changed; all sessions revoked so they re-authenticate with new privileges.") : l("حُدّث المستخدم.", "User updated."), "success");
      }
      setModal(null); load();
    } catch (e) { setError(errText(e, locale)); } finally { setBusy(null); }
  };
  const resetPassword = async (u: any) => {
    if (!window.confirm(l(`إصدار رابط إعادة تعيين كلمة المرور لـ ${u.email}؟ ستُلغى جميع جلساته الحالية.`, `Issue a password reset link for ${u.email}? All current sessions will be revoked.`))) return;
    setBusy(`reset-${u.id}`);
    try {
      const d = await post(`/api/staff/users/${u.id}/reset-password`, {});
      toast(l("أُصدر رابط إعادة التعيين وأُلغيت جلسات المستخدم.", "Reset link issued and the user's sessions revoked."), "success");
      if (d.dev_link) setDevLinks({ reset_password: d.dev_link });
      load();
    } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const remove = async () => {
    if (!deleteTarget) return;
    setBusy("delete");
    try { await del(`/api/staff/users/${deleteTarget.id}`); toast(l("حُذف المستخدم وأُخفيت بياناته الشخصية مع الاحتفاظ بتاريخ الاستماع والتحليلات مجهول الهوية. سجل التدقيق يبقى محفوظاً.", "User deleted and personal data removed while listening/analytics history stays anonymised. Audit history is retained."), "success"); setDeleteTarget(null); load(); } catch (e) { toast(errText(e, locale), "error"); setDeleteTarget(null); } finally { setBusy(null); }
  };

  const items = data?.items || [];
  const roleLabels: Record<string, [string, string]> = { REGISTERED: ["مستمع مسجل", "Registered listener"], REVIEWER: ["مراجع", "Reviewer"], ADMIN: ["مدير", "Administrator"] };
  const effectiveOrder: "asc" | "desc" = sort ? order : "desc";
  const sortByHeader = (key: string) => {
    if (sort === key) setOrder(order === "asc" ? "desc" : "asc");
    else {
      setSort(key);
      setOrder(key === "created_at" ? "desc" : "asc");
    }
    setPage(1);
  };
  const totalMatching = typeof data?.total === "number" ? data.total : items.length;
  const selectedIds = Array.from(selected);
  const allSelected = items.length > 0 && items.every((u: any) => selected.has(u.id));
  const someSelected = selected.size > 0 && !allSelected;
  const allMatchingSelected = totalMatching > 0 && selected.size >= totalMatching && allSelected;
  const numberHint = l("أمثلة: 3 أو >3 أو >=3 أو <3 أو 1-5", "Examples: 3, >3, >=3, <3, 1-5");
  const dateHint = l("YYYY-MM-DD أو >=YYYY-MM-DD أو <=YYYY-MM-DD أو A..B", "YYYY-MM-DD, >=YYYY-MM-DD, <=YYYY-MM-DD or A..B");
  const userFilterDefs: Record<string, ColumnFilterDef<any>> = {
    name: { key: "name", type: "text", label: l("تصفية بالمستخدم", "Filter by user"), placeholder: l("الاسم/البريد", "Name / email"), values: (u) => [u.name, u.email] },
    role: {
      key: "role",
      type: "select",
      label: l("تصفية بالدور", "Filter by role"),
      options: [{ value: "", label: l("كل الأدوار", "All roles") }, ...Object.entries(roleLabels).map(([value, pair]) => ({ value, label: l(...pair) }))],
      values: (u) => u.role,
    },
    locale: {
      key: "locale",
      type: "select",
      label: l("تصفية باللغة", "Filter by locale"),
      options: [{ value: "", label: l("كل اللغات", "All locales") }, { value: "ar", label: "العربية" }, { value: "en", label: "English" }],
      values: (u) => u.locale,
    },
    email: {
      key: "email",
      type: "select",
      label: l("تصفية بحالة البريد", "Filter by email state"),
      options: [
        { value: "", label: l("كل حالات البريد", "All email states") },
        { value: "verified", label: l("مؤكد", "Verified") },
        { value: "unverified", label: l("غير مؤكد", "Unverified") },
        { value: "google", label: l("مرتبط بـ Google", "Google linked") },
        { value: "password", label: l("بكلمة مرور", "Has password") },
        { value: "no_password", label: l("بدون كلمة مرور", "No password") },
      ],
      values: (u) => [u.email_verified ? "verified" : "unverified", u.google_linked ? "google" : "", u.has_password ? "password" : "no_password"],
    },
    uploads: { key: "uploads", type: "number", label: l("تصفية بعدد طلبات الرفع", "Filter by uploads count"), placeholder: l("طلبات الرفع ≥ 1", "Uploads ≥ 1"), title: numberHint, values: (u) => u.uploads_count },
    corrections: { key: "corrections", type: "number", label: l("تصفية بعدد التصحيحات", "Filter by corrections count"), placeholder: l("تصحيحات ≥ 1", "Corrections ≥ 1"), title: numberHint, values: (u) => u.corrections_count },
    created: { key: "created", type: "date", label: l("تصفية بتاريخ الإنشاء", "Filter by created date"), placeholder: "YYYY-MM-DD", title: dateHint, values: (u) => u.created_at },
  };
  const userFilterCells: FilterCellDef[] = [
    userFilterDefs.name,
    userFilterDefs.role,
    userFilterDefs.locale,
    userFilterDefs.email,
    [userFilterDefs.uploads, userFilterDefs.corrections],
    userFilterDefs.created,
    null,
  ];
  const userFilterValues: Record<string, string> = { ...filters, role };
  const activeFilterCount = Object.values(userFilterDefs).filter((def) => filterActive(def, userFilterValues[def.key])).length;
  const changeFilter = (key: string, value: string) => {
    if (key === "role") {
      setRole(value);
      setPage(1);
      return;
    }
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };
  const clearFilters = () => {
    setFilters({});
    if (role !== "") setRole("");
    setPage(1);
  };
  const selectAllMatching = async () => {
    if (selectingAll) return;
    setSelectingAll(true);
    try {
      const d = await get(`/api/staff/users${qs({ ...filterParams, include_ids: 1, page: 1, per_page: 1 })}`);
      setSelected(new Set<string>(d.ids || []));
    } catch (e) { toast(errText(e, locale), "error"); } finally { setSelectingAll(false); }
  };
  const bulkUsers = async (action: "delete" | "update") => {
    const ids = Array.from(selected);
    if (!ids.length) return;
    if (action === "delete" && !window.confirm(l(`حذف ${countPhrase(ids.length, "ar", "user")}؟ ستُحذف بياناتهم الشخصية وتبقى التحليلات وسجل التدقيق مجهولي الهوية. الحسابات المحمية تُتخطى.`, `Delete ${countPhrase(ids.length, "en", "user")}? Personal data is removed while analytics and audit history remain anonymised. Protected accounts are skipped.`))) return;
    const fields: Record<string, any> = {};
    if (action === "update") {
      if (bulkForm.role) fields.role = bulkForm.role;
      if (bulkForm.locale) fields.locale = bulkForm.locale;
      if (!Object.keys(fields).length) {
        toast(l("اختر دوراً أو لغة للتعديل.", "Choose a role or locale to update."), "info");
        return;
      }
    }
    setBulkBusy(`bulk-${action}`);
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/users/bulk", ids, { action, fields: action === "update" ? fields : undefined }, 200));
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      toast(action === "delete"
        ? l(`حُذف ${countPhrase(d.deleted, "ar", "user")}.${failed ? ` تُخطي ${num(failed, locale)} (حساب محمي أو غير موجود).` : ""}`, `Deleted ${countPhrase(d.deleted, "en", "user")}.${failed ? ` Skipped ${failed} (protected or missing).` : ""}`)
        : l(`حُدّث ${countPhrase(d.changed, "ar", "user")}.${failed ? ` تُخطي ${num(failed, locale)}.` : ""}`, `Updated ${countPhrase(d.changed, "en", "user")}.${failed ? ` Skipped ${failed}.` : ""}`), failed ? "info" : "success");
      setSelected(new Set()); setBulkOpen(false); setBulkForm({ role: "", locale: "" }); load();
    } catch (e) { toast(errText(e, locale), "error"); } finally { setBulkBusy(null); }
  };
  return (
    <div className="space-y-5">
      <AdminHeader title={l("المستخدمون والأدوار", "Users, roles & safeguards")} desc={l("أنشئ مستخدمين بأي دور، غيّر الأدوار، أصدر روابط إعادة تعيين كلمات المرور، واحذف المستخدمين مع ضوابط الحماية: لا حذف للذات، لا تغيير لدور الذات، لا حذف أو تخفيض لآخر مدير، ولا حذف لمستخدم يملك طلبات رفع أو تصحيحات.", "Create users with any role, change roles, issue password reset links and delete users under safeguards: no self-deletion, no self-role change, no deleting/demoting the last admin, and no deleting a user who owns upload or correction records.")} actions={<div className="flex flex-wrap gap-2"><select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}><option value="">{l("كل الأدوار", "All roles")}</option><option value="REGISTERED">{l(...roleLabels.REGISTERED)}</option><option value="REVIEWER">{l(...roleLabels.REVIEWER)}</option><option value="ADMIN">{l(...roleLabels.ADMIN)}</option></select><div className="relative"><Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="input h-10 rounded-full ps-9 text-sm" placeholder={l("ابحث بالاسم أو البريد…", "Search name or email…")} /></div><Button onClick={() => open({ mode: "create" })} icon={<UserPlus size={16} />}>{l("مستخدم جديد", "New user")}</Button></div>} />
      <DevLinksPanel links={devLinks} onClose={() => setDevLinks(null)} />
      <BulkActionBar
        count={selectedIds.length}
        onClear={() => setSelected(new Set())}
        total={totalMatching}
        allMatching={allMatchingSelected}
        onSelectAll={selectAllMatching}
        selectingAll={selectingAll}
      >
        <Button size="sm" variant="secondary" onClick={() => setBulkOpen(true)} icon={<Edit3 size={14} />}>{l("تعديل الدور/اللغة", "Edit role/locale")}</Button>
        <Button size="sm" variant="danger" onClick={() => bulkUsers("delete")} loading={bulkBusy === "bulk-delete"} icon={<Trash2 size={14} />}>{l("حذف المحدد", "Delete selected")}</Button>
      </BulkActionBar>
      {loading && !data ? <PageLoader /> : !items.length && activeFilterCount === 0 && !q.trim() ? <EmptyState icon={<Users size={28} />} title={l("لا يوجد مستخدمون مطابقون", "No matching users")} /> : (
        <div className="panel overflow-x-auto">
          <table className="table-base min-w-[1180px]">
            <thead><tr>
              <th className="w-8"><SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={(c) => setSelected(c ? new Set(items.map((u: any) => u.id)) : new Set())} label={l("تحديد الكل في الصفحة", "Select all on page")} /></th>
              <SortableTh label={l("المستخدم", "User")} sortKey="name" sort={sort || "default"} order={effectiveOrder} onSort={sortByHeader} />
              <SortableTh label={l("الدور", "Role")} sortKey="role" sort={sort || "default"} order={effectiveOrder} onSort={sortByHeader} />
              <SortableTh label={l("اللغة", "Locale")} sortKey="locale" sort={sort || "default"} order={effectiveOrder} onSort={sortByHeader} />
              <SortableTh label={l("البريد", "Email")} sortKey="email" sort={sort || "default"} order={effectiveOrder} onSort={sortByHeader} />
              <SortableTh label={l("الملكية", "Ownership")} sortKey="uploads" sort={sort || "default"} order={effectiveOrder} onSort={sortByHeader} />
              <SortableTh label={l("أُنشئ", "Created")} sortKey="created_at" sort={sort || "default"} order={effectiveOrder} onSort={sortByHeader} />
              <th className="text-end">{l("إجراءات", "Actions")}</th>
            </tr>
            <ColumnFilterRow cells={userFilterCells} values={userFilterValues} onChange={changeFilter} onClear={clearFilters} activeCount={activeFilterCount} />
            </thead>
            <tbody>
              {!items.length && <tr><td colSpan={8} className="py-6 text-center text-sm text-muted">{l("لا يوجد مستخدمون مطابقون لعوامل التصفية.", "No users match the column filters.")}</td></tr>}
              {items.map((u: any) => (
                <tr key={u.id} className={cn("hover:bg-surface2/40", selected.has(u.id) && "bg-gold/[0.06]")}>
                  <td><input type="checkbox" className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]" checked={selected.has(u.id)} onChange={() => setSelected((prev) => { const n = new Set(prev); n.has(u.id) ? n.delete(u.id) : n.add(u.id); return n; })} aria-label={l("تحديد", "Select")} /></td>
                  <td><div className="flex items-center gap-2.5"><span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand to-brand2 text-[11px] font-bold text-white dark:text-[#041817]">{initialsOf(u.name || u.email)}</span><div><div className="font-bold">{u.name || "—"}{u.is_self && <span className="ms-1.5 rounded-full bg-gold/15 px-1.5 py-0.5 text-[10px] font-bold text-gold">{l("أنت", "You")}</span>}</div><div className="text-[11px] text-muted ltr">{u.email}</div></div></div></td>
                  <td><Badge tone={u.role === "ADMIN" ? "gold" : u.role === "REVIEWER" ? "brand" : "muted"}>{l(...(roleLabels[u.role] || [u.role, u.role]))}</Badge></td>
                  <td className="text-xs">{u.locale === "ar" ? "العربية" : "English"}</td>
                  <td>{u.email_verified ? <Badge tone="success">{l("مؤكد", "Verified")}</Badge> : <Badge tone="danger">{l("غير مؤكد", "Unverified")}</Badge>}<div className="mt-1 text-[10px] text-muted">{u.has_password ? l("كلمة مرور", "Password") : l("بدون كلمة مرور", "No password")}{u.google_linked ? " • Google" : ""}</div></td>
                  <td className="text-xs">{l(`طلبات الرفع: ${num(u.uploads_count, locale)} • التصحيحات: ${num(u.corrections_count, locale)}`, `Uploads: ${u.uploads_count} • Corrections: ${u.corrections_count}`)}</td>
                  <td className="whitespace-nowrap text-xs">{formatDateTime(u.created_at, locale)}</td>
                  <td className="text-end"><div className="flex flex-wrap justify-end gap-1"><button type="button" className="btn-icon h-8 w-8" onClick={() => open({ mode: "edit", user: u })} title={t("edit")} aria-label={t("edit")}><Edit3 size={14} /></button><button type="button" className="btn-icon h-8 w-8" onClick={() => resetPassword(u)} disabled={busy === `reset-${u.id}`} title={l("إصدار رابط إعادة تعيين كلمة المرور", "Issue password reset link")} aria-label={l("إعادة تعيين كلمة المرور", "Reset password")}>{busy === `reset-${u.id}` ? <Spinner size={13} /> : <KeyRound size={14} />}</button><button type="button" className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" onClick={() => setDeleteTarget(u)} disabled={!u.deletable} title={!u.deletable ? l("محظور: حساب ذاتي أو آخر مدير أو يملك سجلات", "Blocked: self, last admin or owns records") : t("delete")} aria-label={t("delete")}><Trash2 size={14} /></button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && <div className="flex items-center justify-center gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button><span className="text-xs text-muted">{num(page, locale)} / {num(data.pages, locale)}</span><Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button></div>}

      <Modal open={!!modal} onClose={() => setModal(null)} title={modal?.mode === "create" ? l("مستخدم جديد", "New user") : l(`تعديل ${modal?.user?.email}`, `Edit ${modal?.user?.email}`)} size="md" footer={<><Button variant="secondary" onClick={() => setModal(null)}>{t("cancel")}</Button><Button onClick={save} loading={busy === "save"} icon={<Save size={16} />}>{modal?.mode === "create" ? l("إنشاء وإرسال الدعوة", "Create & send invite") : t("save")}</Button></>}>
        <div className="space-y-4">
          <ErrorBanner message={error} />
          {modal?.mode === "create" && <Field label={l("البريد الإلكتروني", "Email")} required><input type="email" className="input ltr" dir="ltr" value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الاسم", "Name")}><input className="input" value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} /></Field>
            <Field label={l("الدور", "Role")} hint={modal?.mode === "edit" && modal.user.is_self ? l("لا يمكنك تغيير دورك بنفسك.", "You cannot change your own role.") : modal?.mode === "edit" && modal.user.role === "ADMIN" && (data?.admin_count || 0) <= 1 ? l("هذا آخر مدير؛ لا يمكن تخفيضه.", "This is the last admin and cannot be demoted.") : undefined}>
              <select className="input" value={form.role || "REGISTERED"} disabled={modal?.mode === "edit" && modal.user.is_self} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="REGISTERED">{l(...roleLabels.REGISTERED)}</option>
                <option value="REVIEWER">{l(...roleLabels.REVIEWER)}</option>
                <option value="ADMIN">{l(...roleLabels.ADMIN)}</option>
              </select>
            </Field>
            <Field label={l("اللغة المفضلة", "Preferred locale")}><select className="input" value={form.locale || "ar"} onChange={(e) => setForm({ ...form, locale: e.target.value })}><option value="ar">العربية</option><option value="en">English</option></select></Field>
            {modal?.mode === "create" && <Field label={l("كلمة مرور مبدئية (اختياري)", "Initial password (optional)")} hint={l("اتركها فارغة لإرسال رابط تعيين كلمة المرور مع الدعوة (8 أحرف على الأقل إذا أُدخلت).", "Leave empty to send a password setup link with the invite (min 8 chars if provided).")}><input type="password" className="input ltr" dir="ltr" value={form.password || ""} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" /></Field>}
            {modal?.mode === "edit" && <Field label={l("رقم الجوال (اختياري)", "Phone (optional)")}><input className="input ltr" dir="ltr" value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={24} /></Field>}
          </div>
          {modal?.mode === "edit" && form.role !== modal.user.role && <p className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3 text-xs leading-6 text-gold">{l("تغيير الدور سيُلغي جميع جلسات المستخدم فوراً (بما فيها جلسة لوحة الفريق) ليعيد الدخول بالصلاحيات الجديدة.", "Changing the role immediately revokes all of the user's sessions (including staff console) so they re-authenticate with the new privileges.")}</p>}
        </div>
      </Modal>
      <Modal open={!!deleteTarget} onClose={() => setDeleteTarget(null)} title={l("حذف المستخدم", "Delete user")} size="sm" footer={<><Button variant="secondary" onClick={() => setDeleteTarget(null)}>{t("cancel")}</Button><Button variant="danger" onClick={remove} loading={busy === "delete"} icon={<Trash2 size={15} />}>{l("حذف المستخدم", "Delete user")}</Button></>}>
        <p className="text-sm leading-7 text-muted">{l(`سيُحذف حساب «${deleteTarget?.email}» وبياناته الشخصية (المفضلة، القوائم، التقييمات، الملاحظات، الإشعارات) نهائياً، وتبقى إحصاءات الاستماع والتحليلات وسجل التدقيق بشكل مجهول الهوية. لا يمكن حذف مستخدم يملك طلبات رفع أو تصحيحات.`, `The account “${deleteTarget?.email}” and personal data (favorites, playlists, ratings, notes, notifications) will be permanently deleted; listening/analytics history and audit entries remain anonymised. Users owning upload or correction records cannot be deleted.`)}</p>
      </Modal>
      <Modal open={bulkOpen} onClose={() => setBulkOpen(false)} title={l(`تعديل المحدد (${num(selectedIds.length, locale)})`, `Bulk edit selected (${selectedIds.length})`)} size="md" footer={<><Button variant="secondary" onClick={() => setBulkOpen(false)} disabled={!!bulkBusy}>{t("cancel")}</Button><Button onClick={() => bulkUsers("update")} loading={bulkBusy === "bulk-update"} icon={<Save size={16} />}>{l("تطبيق التعديل", "Apply changes")}</Button></>}>
        <div className="space-y-4">
          <p className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3 text-xs leading-6 text-gold">{l("تغيير الدور يُلغي فوراً جميع جلسات الحساب ليعيد الدخول بالصلاحيات الجديدة. الحسابات المحمية (أنت، آخر مدير) تُتخطى.", "Changing a role immediately revokes all of the account's sessions so they re-authenticate with the new privileges. Protected accounts (you, last admin) are skipped.")}</p>
          <Field label={l("الدور", "Role")}>
            <select className="input" value={bulkForm.role} onChange={(e) => setBulkForm({ ...bulkForm, role: e.target.value })}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              <option value="REGISTERED">{l(...roleLabels.REGISTERED)}</option>
              <option value="REVIEWER">{l(...roleLabels.REVIEWER)}</option>
              <option value="ADMIN">{l(...roleLabels.ADMIN)}</option>
            </select>
          </Field>
          <Field label={l("اللغة المفضلة", "Preferred locale")}>
            <select className="input" value={bulkForm.locale} onChange={(e) => setBulkForm({ ...bulkForm, locale: e.target.value })}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              <option value="ar">{l("العربية", "Arabic")}</option>
              <option value="en">English</option>
            </select>
          </Field>
        </div>
      </Modal>
    </div>
  );
}
function initialsOf(s: string): string {
  const p = (s || "").trim().split(/\s+/).filter(Boolean);
  return (p[0]?.[0] || "؟") + (p[1]?.[0] || "");
}

// ===========================================================================
// Analytics & CSV export
// ===========================================================================
export function StaffAnalyticsPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setLoading(true);
    get(`/api/staff/analytics?days=${days}`).then(setData).catch((e) => toast(errText(e, locale), "error")).finally(() => setLoading(false));
  }, [days, toast, locale]);
  if (loading && !data) return <PageLoader />;
  if (!data) return <EmptyState title={t("error_generic")} />;
  const totals = data.totals || {};
  const kpis = [
    { label: l("إجمالي الأحداث", "Total events"), value: num(totals.events, locale), icon: Activity },
    { label: l("زوار فريدون (مجهولون)", "Unique visitors (pseudonymous)"), value: num(totals.unique_visitors, locale), icon: Users },
    { label: l("مستخدمون نشطون", "Active signed-in users"), value: num(totals.unique_users, locale), icon: UserCog },
    { label: l("تشغيلات محسوبة (≥ 10 ثوانٍ)", "Counted plays (≥ 10s)"), value: num(totals.counted_plays, locale), icon: BarChart3 },
    { label: l("ثواني استماع", "Listening seconds"), value: num(Math.round(totals.listening_seconds || 0), locale), icon: Activity },
    { label: l("تسجيلات جديدة", "New signups"), value: num(totals.signups, locale), icon: UserPlus },
    { label: l("طلبات رفع", "Upload requests"), value: num(totals.uploads, locale), icon: FileText },
  ];
  const eventLabels: Record<string, [string, string]> = { page_view: ["مشاهدة صفحة", "Page view"], play: ["تشغيل", "Play"], listen_complete: ["إكمال استماع", "Listen complete"], search: ["بحث", "Search"], favorite: ["إضافة للمفضلة", "Favorite"], playlist_add: ["إضافة لقائمة", "Playlist add"], download: ["طلب تنزيل", "Download"], verify: ["تحقق من ملف", "Verify"], upload_submit: ["إرسال رفع", "Upload submit"], feedback_submit: ["إرسال ملاحظة", "Feedback"], correction_submit: ["طلب تصحيح", "Correction"], share: ["مشاركة", "Share"], sign_in: ["دخول", "Sign in"], sign_up: ["تسجيل حساب", "Sign up"] };
  return (
    <div className="space-y-5">
      <AdminHeader title={l("التحليلات والتصدير", "Analytics & export")} desc={l("تحليلات مجمّعة من الطرف الأول: أحداث محلية فقط، بلا PII وبلا نصوص بحث خام. تُخزَّن بمعرّفات مستعارة وتُحذف تلقائياً وفق مدة الاحتفاظ.", "Aggregated first-party analytics: local events only, no PII and no raw search text. Stored under pseudonymous identifiers and purged automatically per the retention window.")} actions={<><Tabs tabs={[{ id: "7", label: l("7 أيام", "7 days") }, { id: "30", label: l("30 يوماً", "30 days") }, { id: "90", label: l("90 يوماً", "90 days") }]} value={String(days)} onChange={(v) => setDays(Number(v))} /><a href={`/api/staff/analytics/export?days=${days}`} className="btn-secondary btn-sm" download><Download size={15} /> {l("تصدير CSV", "Export CSV")}</a></>} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        {kpis.map((k) => (
          <div key={k.label} className="panel p-4"><div className="flex items-center gap-2 text-gold"><k.icon size={16} /><span className="font-display text-2xl font-bold text-ink">{k.value}</span></div><div className="mt-1.5 text-[11px] leading-5 text-muted">{k.label}</div></div>
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <section className="panel p-5">
          <h2 className="mb-3 font-display text-lg font-bold">{l("الأحداث اليومية", "Daily events")}</h2>
          <div dir="ltr" className="h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.daily || []} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#3abeac" stopOpacity={0.5} /><stop offset="95%" stopColor="#3abeac" stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                <XAxis dataKey="day" tick={{ fontSize: 10 }} stroke="currentColor" />
                <YAxis tick={{ fontSize: 10 }} stroke="currentColor" allowDecimals={false} />
                <Tooltip contentStyle={{ background: "rgb(var(--c-surface))", border: "1px solid rgb(var(--c-line))", borderRadius: 12, fontSize: 12, color: "rgb(var(--c-ink))" }} />
                <Area type="monotone" dataKey="count" stroke="#e2b866" strokeWidth={2} fill="url(#ga)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="panel p-5">
          <h2 className="mb-3 font-display text-lg font-bold">{l("توزيع الأحداث", "Event breakdown")}</h2>
          <div dir="ltr" className="h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(data.events || []).map((e: any) => ({ ...e, label: locale === "ar" ? (eventLabels[e.name]?.[0] || e.name) : (eventLabels[e.name]?.[1] || e.name) }))} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} stroke="currentColor" interval={0} angle={-22} textAnchor="end" height={58} />
                <YAxis tick={{ fontSize: 10 }} stroke="currentColor" allowDecimals={false} />
                <Tooltip contentStyle={{ background: "rgb(var(--c-surface))", border: "1px solid rgb(var(--c-line))", borderRadius: 12, fontSize: 12, color: "rgb(var(--c-ink))" }} />
                <Bar dataKey="count" fill="#3abeac" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="panel p-5">
          <h2 className="mb-3 font-display text-lg font-bold">{l("أكثر الصفحات زيارة", "Top pages")}</h2>
          <div className="space-y-1.5">
            {(data.top_pages || []).map((p: any) => {
              const max = Math.max(1, ...(data.top_pages || []).map((x: any) => x.count));
              return (
                <div key={p.path} className="flex items-center gap-3 text-xs">
                  <span className="w-56 truncate font-mono text-[11px] text-ink/80 ltr" title={p.path}>{p.path || "/"}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-gold" style={{ width: `${(p.count / max) * 100}%` }} /></div>
                  <span className="w-12 text-end font-bold">{num(p.count, locale)}</span>
                </div>
              );
            })}
            {!(data.top_pages || []).length && <p className="text-sm text-muted">{l("لا توجد بيانات صفحات بعد.", "No page data yet.")}</p>}
          </div>
        </section>
        <section className="panel p-5">
          <h2 className="mb-3 font-display text-lg font-bold">{l("أكثر التسجيلات تفاعلاً", "Top recordings by events")}</h2>
          {(data.top_tracks || []).length ? (
            <div className="space-y-2">
              {data.top_tracks.map((tr: any) => (
                <div key={tr.id} className="flex items-center gap-3 rounded-2xl border border-line/70 px-3 py-2 text-xs">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand/12 font-bold text-brand">{num(tr.events, locale)}</span>
                  <Link to={`/${locale}/staff/tracks?edit=${tr.id}`} className="min-w-0 flex-1 truncate font-semibold hover:text-brand">{tr.title}</Link>
                  <span className="shrink-0 text-muted">{countPhrase(tr.play_count || 0, locale, "play")}</span>
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-muted">{l("لا توجد تفاعلات مسجلة بعد.", "No tracked interactions yet.")}</p>}
        </section>
      </div>
      <p className="text-[11px] leading-6 text-muted">{l(`مدة الاحتفاظ بالتحليلات: ${countPhrase(data.retention?.analytics_days || 90, "ar", "day")} • الأخطاء: ${countPhrase(data.retention?.errors_days || 90, "ar", "day")} • التدقيق: ${countPhrase(data.retention?.audit_days || 730, "ar", "day")}.`, `Retention — analytics: ${countPhrase(data.retention?.analytics_days || 90, "en", "day")} • errors: ${countPhrase(data.retention?.errors_days || 90, "en", "day")} • audit: ${countPhrase(data.retention?.audit_days || 730, "en", "day")}.`)}</p>
    </div>
  );
}

// ===========================================================================
// Error reports
// ===========================================================================
export function StaffErrorsPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [status, setStatus] = useState("open");
  const [surface, setSurface] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await get(`/api/staff/errors?status=${status}&surface=${surface}&page=${page}&per_page=20`)); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [status, surface, page, toast, locale]);
  useEffect(() => { load(); }, [load]);
  const resolve = async (e: any) => {
    setBusy(`r-${e.id}`);
    try { await post(`/api/staff/errors/${e.id}/resolve`, {}); toast(l("عُلّم التقرير كمحلول.", "Error report marked as resolved."), "success"); load(); } catch (err) { toast(errText(err, locale), "error"); } finally { setBusy(null); }
  };
  const remove = async (e: any) => {
    if (!window.confirm(l("حذف مجموعة الأخطاء هذه نهائياً؟", "Permanently delete this error group?"))) return;
    setBusy(`d-${e.id}`);
    try { await del(`/api/staff/errors/${e.id}`); toast(l("حُذفت مجموعة الأخطاء.", "Error group deleted."), "success"); load(); } catch (err) { toast(errText(err, locale), "error"); } finally { setBusy(null); }
  };
  const counts = data?.counts || {};
  return (
    <div className="space-y-5">
      <AdminHeader title={l("تقارير الأخطاء", "Error reports")} desc={l("أخطاء الخادم (500) وتقارير الواجهة مجمّعة ببصمة مشتركة ومُنقّاة من البيانات الشخصية. عالج المجموعات أو احذفها؛ تُحذف تلقائياً بعد مدة الاحتفاظ.", "Server errors (500) and frontend reports grouped by a shared fingerprint and scrubbed of PII. Resolve or delete groups; they are purged automatically after the retention window.")} actions={<select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={surface} onChange={(e) => { setSurface(e.target.value); setPage(1); }}><option value="">{l("كل الأسطح", "All surfaces")}</option><option value="public">{l("الموقع العام", "Public")}</option><option value="staff">{l("لوحة الفريق", "Staff")}</option></select>} />
      <Tabs tabs={[{ id: "open", label: l("مفتوحة", "Open"), count: counts.open || 0 }, { id: "resolved", label: l("محلولة", "Resolved"), count: counts.resolved || 0 }, { id: "all", label: t("all") }]} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
      {loading && !data ? <PageLoader /> : !(data?.items || []).length ? <EmptyState icon={<CheckCircle2 size={28} />} title={l("لا توجد أخطاء مطابقة", "No matching errors")} description={l("سجل الأخطاء نظيف ضمن عوامل التصفية الحالية.", "The error log is clean for the current filters.")} /> : (
        <div className="space-y-3">
          {data.items.map((e: any) => (
            <article key={e.id} className={cn("panel p-4", !e.resolved_at && "border-danger/30")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={e.resolved_at ? "success" : "danger"}>{e.resolved_at ? l("محلول", "Resolved") : l("مفتوح", "Open")}</Badge>
                    <Badge tone={e.surface === "staff" ? "gold" : "brand"}>{e.surface === "staff" ? l("لوحة الفريق", "Staff") : l("الموقع العام", "Public")}</Badge>
                    <span className="font-mono text-xs font-bold text-ink/85 ltr">{e.error_type}</span>
                    <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10px] font-bold text-muted">×{num(e.count, locale)}</span>
                    <span className="font-mono text-[10px] text-muted ltr">{e.route}</span>
                  </div>
                  <p className="mt-2 break-words text-sm font-semibold leading-7 text-ink/90">{e.message}</p>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted"><span>{l("أول ظهور", "First seen")}: {formatDateTime(e.first_seen, locale)}</span><span>{l("آخر ظهور", "Last seen")}: {formatDateTime(e.last_seen, locale)} ({timeAgo(e.last_seen, locale)})</span><span className="font-mono ltr">{e.fingerprint}</span></div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {!e.resolved_at && <Button size="sm" variant="secondary" onClick={() => resolve(e)} loading={busy === `r-${e.id}`} icon={<CheckCircle2 size={14} />}>{l("حل", "Resolve")}</Button>}
                  <button type="button" className="btn-icon h-9 w-9 hover:border-danger/50 hover:text-danger" onClick={() => remove(e)} disabled={busy === `d-${e.id}`} title={t("delete")} aria-label={t("delete")}><Trash2 size={15} /></button>
                </div>
              </div>
              {e.stack && <details className="mt-2.5 rounded-2xl bg-surface2/60 p-3"><summary className="cursor-pointer text-xs font-bold text-muted">{l("التتبع المختصر (منقّى)", "Bounded stack trace (scrubbed)")}</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-5 text-muted ltr" dir="ltr">{e.stack}</pre></details>}
            </article>
          ))}
          {data.pages > 1 && <div className="flex items-center justify-center gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button><span className="text-xs text-muted">{num(page, locale)} / {num(data.pages, locale)}</span><Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button></div>}
        </div>
      )}
    </div>
  );
}

// ===========================================================================
// Audit trail
// ===========================================================================
export function StaffAuditPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState("created_at");
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [selectingAll, setSelectingAll] = useState(false);
  const [copyingAll, setCopyingAll] = useState(false);
  const debouncedFilters = useDebouncedValue(filters, 300);

  // Filter criteria (top panel + column filters) — changing any of them clears the selection.
  const filterParams = useMemo(() => {
    const params: Record<string, any> = {
      actor: actor.trim(),
      action: action.trim(),
      entity_type: entityType,
      q: q.trim(),
      entity_id: (debouncedFilters.entity_id || "").trim(),
    };
    const range = parseDateFilter(debouncedFilters.created || "");
    if (range?.from) params.created_from = range.from.toISOString();
    if (range?.to) params.created_to = range.to.toISOString();
    return params;
  }, [actor, action, entityType, q, debouncedFilters]);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await get(`/api/staff/audit${qs({ ...filterParams, page, per_page: 50, sort, order })}`)); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [filterParams, page, sort, order, toast, locale]);
  useEffect(() => {
    const tm = window.setTimeout(load, 300);
    return () => window.clearTimeout(tm);
  }, [load]);
  useEffect(() => { setSelected(new Set()); }, [filterParams]);
  const items = data?.items || [];
  const totalMatching = typeof data?.total === "number" ? data.total : items.length;
  const sortByHeader = (key: string) => {
    if (sort === key) setOrder(order === "asc" ? "desc" : "asc");
    else {
      setSort(key);
      setOrder(key === "created_at" ? "desc" : "asc");
    }
    setPage(1);
  };
  const selectedIds = Array.from(selected);
  const allSelected = items.length > 0 && items.every((a: any) => selected.has(a.id));
  const someSelected = selected.size > 0 && !allSelected;
  const allMatchingSelected = totalMatching > 0 && selected.size >= totalMatching && allSelected;
  const entityTypes = ["track", "upload", "correction", "user", "performer", "place", "location_category", "genre", "curated_section", "feedback", "settings", "search", "recommendations", "hadith_corpus", "hadith_entry", "lyrics", "catalog"];
  const dateHint = l("YYYY-MM-DD أو >=YYYY-MM-DD أو <=YYYY-MM-DD أو A..B (الشهر والسنة مسموحان)", "YYYY-MM-DD, >=YYYY-MM-DD, <=YYYY-MM-DD or A..B (month/year allowed)");
  const auditFilterDefs: Record<string, ColumnFilterDef<any>> = {
    created: { key: "created", type: "date", label: l("تصفية بتاريخ السجل", "Filter by time"), placeholder: "YYYY-MM-DD", title: dateHint, values: (a) => a.created_at },
    actor: { key: "actor", type: "text", label: l("تصفية بالفاعل", "Filter by actor"), placeholder: l("اسم/معرّف/دور", "Name / ID / role"), values: (a) => [a.actor_label, a.actor_id, a.actor_role] },
    action: { key: "action", type: "text", label: l("تصفية بالإجراء", "Filter by action"), placeholder: l("الإجراء", "Action"), values: (a) => a.action },
    entity_type: {
      key: "entity_type",
      type: "select",
      label: l("تصفية بنوع الكيان", "Filter by entity type"),
      options: [{ value: "", label: l("كل الكيانات", "All entities") }, ...entityTypes.map((x) => ({ value: x, label: x }))],
      values: (a) => a.entity_type,
    },
    entity_id: { key: "entity_id", type: "text", label: l("تصفية بمعرّف الكيان", "Filter by entity ID"), placeholder: l("معرّف الكيان", "Entity ID"), values: (a) => a.entity_id },
    summary: { key: "summary", type: "text", label: l("تصفية بالملخص", "Filter by summary"), placeholder: l("الملخص/المعرّف", "Summary / entity ID"), values: (a) => [a.summary, a.entity_id] },
  };
  const auditFilterCells: FilterCellDef[] = [
    auditFilterDefs.created,
    auditFilterDefs.actor,
    auditFilterDefs.action,
    [auditFilterDefs.entity_type, auditFilterDefs.entity_id],
    auditFilterDefs.summary,
    null,
  ];
  const auditFilterValues: Record<string, string> = { ...filters, actor, action, entity_type: entityType, summary: q };
  const activeFilterCount = Object.values(auditFilterDefs).filter((def) => filterActive(def, auditFilterValues[def.key])).length;
  const changeFilter = (key: string, value: string) => {
    if (key === "actor") setActor(value);
    else if (key === "action") setAction(value);
    else if (key === "entity_type") setEntityType(value);
    else if (key === "summary") setQ(value);
    else setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };
  const clearFilters = () => {
    setFilters({});
    setActor("");
    setAction("");
    setEntityType("");
    setQ("");
    setPage(1);
  };
  const selectAllMatching = async () => {
    if (selectingAll) return;
    setSelectingAll(true);
    try {
      const d = await get(`/api/staff/audit${qs({ ...filterParams, include_ids: 1, page: 1, per_page: 1 })}`);
      setSelected(new Set<number>((d.ids || []).map(Number)));
    } catch (e) { toast(errText(e, locale), "error"); } finally { setSelectingAll(false); }
  };
  const copySelected = async () => {
    if (!selectedIds.length) return;
    let rows = items.filter((a: any) => selected.has(a.id));
    if (rows.length < selectedIds.length) {
      // Selection spans multiple pages ("select all matching results") — fetch every matching row.
      setCopyingAll(true);
      try {
        const d = await get(`/api/staff/audit${qs({ ...filterParams, all: 1 })}`);
        rows = (d.items || []).filter((a: any) => selected.has(a.id));
      } catch (e) {
        toast(errText(e, locale), "error");
        setCopyingAll(false);
        return;
      }
      setCopyingAll(false);
    }
    if (!rows.length) return;
    const text = rows.map((a: any) => [a.created_at, a.actor_label, a.action, a.entity_type || "", a.entity_id || "", a.summary].join("\t")).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast(l(`نُسخ ${countPhrase(rows.length, "ar", "entry")} من سجل التدقيق.`, `Copied ${countPhrase(rows.length, "en", "entry")} from the audit trail.`), "success");
    } catch {
      toast(l("تعذر النسخ إلى الحافظة.", "Could not copy to the clipboard."), "error");
    }
  };
  return (
    <div className="space-y-5">
      <AdminHeader title={l("سجل التدقيق", "Staff audit trail")} desc={l("كل إجراء فريق يُسجَّل مع الفاعل ودوره والإجراء والكيان والقيم قبل/بعد (مع تنقيح الأسرار والملفات). يبقى السجل بعد حذف الفاعل، وتُطبَّق عليه مدة الاحتفاظ القابلة للضبط.", "Every staff action is recorded with actor, role, action, entity and redacted before/after values (secrets and file contents are scrubbed). Entries survive actor deletion and follow the configurable retention window.")} />
      <div className="panel flex flex-wrap items-end gap-2.5 p-3.5">
        <label className="min-w-[150px] flex-1"><span className="mb-1 block text-[10px] font-bold text-muted">{l("الفاعل (اسم/معرّف/دور)", "Actor (label/id/role)")}</span><input className="input h-9 py-1.5 text-sm" value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} placeholder="ADMIN أو بريد…" /></label>
        <label className="min-w-[150px] flex-1"><span className="mb-1 block text-[10px] font-bold text-muted">{l("الإجراء", "Action")}</span><input className="input h-9 py-1.5 text-sm ltr" dir="ltr" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} placeholder="track.metadata_edit" list="audit-actions" /><datalist id="audit-actions">{(data?.action_prefixes || []).map((p: string) => <option key={p} value={p + "."} />)}</datalist></label>
        <label className="min-w-[130px]"><span className="mb-1 block text-[10px] font-bold text-muted">{l("نوع الكيان", "Entity type")}</span><select className="input h-9 py-1.5 text-sm" value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }}><option value="">{l("الكل", "All")}</option>{["track", "upload", "correction", "user", "performer", "place", "location_category", "genre", "curated_section", "feedback", "settings", "search", "recommendations", "hadith_corpus", "hadith_entry", "lyrics", "catalog"].map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
        <label className="min-w-[160px] flex-1"><span className="mb-1 block text-[10px] font-bold text-muted">{l("بحث في الملخص/المعرّف", "Search summary/entity id")}</span><input className="input h-9 py-1.5 text-sm" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label>
        <Button size="sm" variant="secondary" className="h-9" onClick={load} icon={<RefreshCw size={14} />}>{l("تحديث", "Refresh")}</Button>
      </div>
      <BulkActionBar
        count={selectedIds.length}
        onClear={() => setSelected(new Set())}
        total={totalMatching}
        allMatching={allMatchingSelected}
        onSelectAll={selectAllMatching}
        selectingAll={selectingAll}
      >
        <Button size="sm" variant="secondary" onClick={copySelected} loading={copyingAll} icon={<Copy size={14} />}>{l("نسخ ملخصات المحدد", "Copy selected summaries")}</Button>
        <Button size="sm" variant="secondary" onClick={() => setExpanded((prev) => { const n = new Set(prev); selectedIds.forEach((id) => n.add(id)); return n; })} icon={<ArrowDown size={14} />}>{l("توسيع المحدد", "Expand selected")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setExpanded((prev) => { const n = new Set(prev); selectedIds.forEach((id) => n.delete(id)); return n; })} icon={<ArrowUp size={14} />}>{l("طي المحدد", "Collapse selected")}</Button>
      </BulkActionBar>
      {loading && !data ? <PageLoader /> : !items.length && activeFilterCount === 0 ? <EmptyState icon={<ShieldCheck size={28} />} title={l("لا توجد سجلات مطابقة", "No matching audit entries")} /> : (
        <div className="panel overflow-x-auto">
          <table className="table-base min-w-[1160px]">
            <thead><tr>
              <th className="w-8"><SelectAllCheckbox checked={allSelected} indeterminate={someSelected} onChange={(c) => setSelected(c ? new Set(items.map((a: any) => a.id)) : new Set())} label={l("تحديد الكل في الصفحة", "Select all on page")} /></th>
              <SortableTh label={l("الوقت", "Time")} sortKey="created_at" sort={sort} order={order} onSort={sortByHeader} />
              <SortableTh label={l("الفاعل", "Actor")} sortKey="actor" sort={sort} order={order} onSort={sortByHeader} />
              <SortableTh label={l("الإجراء", "Action")} sortKey="action" sort={sort} order={order} onSort={sortByHeader} />
              <SortableTh label={l("الكيان", "Entity")} sortKey="entity_type" sort={sort} order={order} onSort={sortByHeader} />
              <SortableTh label={l("الملخص", "Summary")} sortKey="summary" sort={sort} order={order} onSort={sortByHeader} />
              <th className="w-8" />
            </tr>
            <ColumnFilterRow cells={auditFilterCells} values={auditFilterValues} onChange={changeFilter} onClear={clearFilters} activeCount={activeFilterCount} />
            </thead>
            <tbody>
              {!items.length && <tr><td colSpan={7} className="py-6 text-center text-sm text-muted">{l("لا توجد سجلات مطابقة لعوامل التصفية.", "No audit entries match the column filters.")}</td></tr>}
              {items.map((a: any) => (
                <React.Fragment key={a.id}>
                  <tr className={cn("cursor-pointer hover:bg-surface2/40", selected.has(a.id) && "bg-gold/[0.06]")} onClick={() => setExpanded((prev) => { const n = new Set(prev); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n; })}>
                    <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]" checked={selected.has(a.id)} onChange={() => setSelected((prev) => { const n = new Set(prev); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n; })} aria-label={l("تحديد", "Select")} /></td>
                    <td className="whitespace-nowrap text-xs">{formatDateTime(a.created_at, locale)}<div className="text-[10px] text-muted">{timeAgo(a.created_at, locale)}</div></td>
                    <td className="text-xs"><div className="font-semibold">{a.actor_label}</div><div className="text-[10px] text-muted">{a.actor_role}{a.actor_id ? ` • ${a.actor_id}` : l(" • حساب محذوف", " • deleted account")}</div></td>
                    <td><span className="rounded-full bg-brand/10 px-2 py-0.5 font-mono text-[10px] text-brand ltr">{a.action}</span></td>
                    <td className="text-xs">{a.entity_type ? <><span className="font-semibold">{a.entity_type}</span>{a.entity_id && <div className="font-mono text-[10px] text-muted ltr">{a.entity_id}</div>}</> : "—"}</td>
                    <td className="text-xs leading-6 text-ink/80">{a.summary}</td>
                    <td className="text-center text-muted">{expanded.has(a.id) ? <ArrowUp size={14} /> : <ArrowDown size={14} />}</td>
                  </tr>
                  {expanded.has(a.id) && (
                    <tr>
                      <td colSpan={7} className="bg-surface2/40">
                        <div className="grid gap-3 p-2 md:grid-cols-2">
                          <div><div className="mb-1 text-[11px] font-bold text-muted">{l("القيم قبل", "Before")}</div><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-surface p-3 font-mono text-[10px] leading-5 ltr" dir="ltr">{a.before ? prettyJson(a.before) : "—"}</pre></div>
                          <div><div className="mb-1 text-[11px] font-bold text-muted">{l("القيم بعد", "After")}</div><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-surface p-3 font-mono text-[10px] leading-5 ltr" dir="ltr">{a.after ? prettyJson(a.after) : "—"}</pre></div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && <div className="flex items-center justify-center gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("previous")}</Button><span className="text-xs text-muted">{l(`صفحة ${num(page, locale)} من ${num(data.pages, locale)} • الإجمالي ${num(data.total, locale)}`, `Page ${page} of ${data.pages} • ${data.total} total`)}</span><Button size="sm" variant="secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>{t("next")}</Button></div>}
    </div>
  );
}

// ===========================================================================
// Recommendation controls
// ===========================================================================
export function StaffRecommendationsPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [sources, setSources] = useState({ co_listening: true, content: true, trending: true });
  const [ttl, setTtl] = useState("6");
  const [windowDays, setWindowDays] = useState("14");
  const [busy, setBusy] = useState<string | null>(null);
  const [runQ, setRunQ] = useState("");
  const [runStatus, setRunStatus] = useState("");
  const [runFilters, setRunFilters] = useState<Record<string, string>>({});
  const [runSelected, setRunSelected] = useState<Set<number>>(new Set());
  const load = useCallback(async () => {
    try {
      const d = await get("/api/staff/recommendations");
      setData(d);
      setSources({ co_listening: !!d.sources.co_listening, content: !!d.sources.content, trending: !!d.sources.trending });
      setTtl(String(d.sources.recs_ttl_hours));
      setWindowDays(String(d.sources.trending_window_days));
      setRunSelected(new Set());
    } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [toast, locale]);
  useEffect(() => { load(); }, [load]);
  const saveSettings = async () => {
    setBusy("save");
    try {
      const d = await patch("/api/staff/recommendations/settings", { ...sources, recs_ttl_hours: Number(ttl), trending_window_days: Number(windowDays) });
      toast(l(`حُفظت الإعدادات وجُدولت إعادة بناء التوصيات (مهمة ${d.job_id}).`, `Settings saved and recommendation rebuild queued (job ${d.job_id}).`), "success");
      load();
    } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const rebuildRecs = async () => {
    setBusy("rebuild");
    try { const d = await post("/api/staff/recommendations/rebuild", {}); toast(l(`أُضيفت إعادة البناء إلى قائمة المهام (${d.job_id}).`, `Rebuild queued (job ${d.job_id}).`), "success"); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const rebuildTrending = async () => {
    setBusy("trending");
    try { const d = await post("/api/staff/recommendations/trending/rebuild", {}); toast(l(`أُضيف إعادة حساب الرواج إلى المهام (${d.job_id}).`, `Trending recompute queued (job ${d.job_id}).`), "success"); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const allRuns = data?.runs || [];
  const runNumberHint = l("أمثلة: 3 أو >3 أو >=3 أو <3 أو 1-5", "Examples: 3, >3, >=3, <3, 1-5");
  const runDateHint = l("YYYY-MM-DD أو >=YYYY-MM-DD أو <=YYYY-MM-DD أو A..B (الشهر والسنة مسموحان)", "YYYY-MM-DD, >=YYYY-MM-DD, <=YYYY-MM-DD or A..B (month/year allowed)");
  const runStatusOptions = [
    { value: "", label: l("كل الحالات", "All statuses") },
    { value: "RUNNING", label: l("قيد التشغيل", "Running") },
    { value: "DONE", label: l("مكتملة", "Done") },
    { value: "FAILED", label: l("فاشلة", "Failed") },
  ];
  const runFilterDefs: ColumnFilterDef<any>[] = [
    { key: "id", type: "number", label: l("تصفية برقم العملية", "Filter by run #"), placeholder: "#", title: runNumberHint, values: (r) => r.id },
    { key: "status", type: "select", label: l("تصفية بالحالة", "Filter by status"), options: runStatusOptions, values: (r) => r.status },
    { key: "started_at", type: "date", label: l("تصفية بتاريخ البدء", "Filter by start date"), placeholder: "YYYY-MM-DD", title: runDateHint, values: (r) => r.started_at },
    { key: "finished_at", type: "date", label: l("تصفية بتاريخ الانتهاء", "Filter by finish date"), placeholder: "YYYY-MM-DD", title: runDateHint, values: (r) => r.finished_at },
    { key: "users_count", type: "number", label: l("تصفية بعدد المستخدمين", "Filter by users count"), placeholder: "≥ 1", title: runNumberHint, values: (r) => r.users_count || 0 },
    { key: "items_count", type: "number", label: l("تصفية بعدد العناصر", "Filter by items count"), placeholder: "≥ 1", title: runNumberHint, values: (r) => r.items_count || 0 },
    { key: "detail", type: "text", label: l("بحث في التفاصيل", "Search details"), placeholder: l("التفاصيل/المعرّف", "Detail / ID"), values: (r) => [r.id, r.status, r.detail ? JSON.stringify(r.detail) : "", r.started_at] },
  ];
  const runFilterValues: Record<string, string> = { ...runFilters, status: runStatus, detail: runQ };
  const filteredRuns = applyColumnFilters(allRuns, runFilterDefs, runFilterValues);
  const runActiveFilterCount = runFilterDefs.filter((def) => filterActive(def, runFilterValues[def.key])).length;
  const changeRunFilter = (key: string, value: string) => {
    setRunSelected(new Set());
    if (key === "status") setRunStatus(value);
    else if (key === "detail") setRunQ(value);
    else setRunFilters((prev) => ({ ...prev, [key]: value }));
  };
  const clearRunFilters = () => {
    setRunSelected(new Set());
    setRunFilters({});
    setRunStatus("");
    setRunQ("");
  };
  const { sortKey: runSortKey, order: runOrder, toggleSort: toggleRunSort, sorted: sortedRuns } = useTableSort(filteredRuns, {
    id: (r: any) => r.id,
    status: (r: any) => r.status,
    started_at: (r: any) => r.started_at || "",
    finished_at: (r: any) => r.finished_at || "",
    users_count: (r: any) => r.users_count || 0,
    items_count: (r: any) => r.items_count || 0,
  }, "started_at", "desc");
  const selectedRunIds = Array.from(runSelected);
  const allRunsSelected = sortedRuns.length > 0 && sortedRuns.every((r: any) => runSelected.has(r.id));
  const someRunsSelected = runSelected.size > 0 && !allRunsSelected;
  const copySelectedRuns = async () => {
    const rows = sortedRuns.filter((r: any) => runSelected.has(r.id));
    if (!rows.length) return;
    const text = rows.map((r: any) => [r.id, r.status, r.started_at || "", r.finished_at || "", r.users_count || 0, r.items_count || 0, r.detail ? JSON.stringify(r.detail) : ""].join("\t")).join("\n");
    try { await navigator.clipboard.writeText(text); toast(l(`نُسخت ${countPhrase(rows.length, "ar", "run")}.`, `Copied ${countPhrase(rows.length, "en", "run")}.`), "success"); } catch { toast(l("تعذر النسخ إلى الحافظة.", "Could not copy to the clipboard."), "error"); }
  };
  if (loading && !data) return <PageLoader />;
  if (!data) return <EmptyState title={t("error_generic")} />;
  const st = data.stats || {};
  const anySource = sources.co_listening || sources.content || sources.trending;
  return (
    <div className="space-y-5">
      <AdminHeader title={l("التوصيات والرواج", "Recommendations & trending")} desc={l("تحكم في مصادر التوصيات الهجينة (الاستماع المشترك، تشابه المحتوى، والرواج الاحتياطي)، ومدة صلاحية التخزين المؤقت، ونافذة الرواج المتلاشي، وأعد البناء يدوياً. تُستبعد التشغيلات الأخيرة وتُطبَّق حدود تنوع حسب التصنيف والمكان.", "Control hybrid recommendation sources (co-listening, content similarity, trending fallback), cache TTL and the decaying trending window, and rebuild manually. Recent plays are excluded and diversity caps apply by genre and place.")} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <section className="panel p-5">
          <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><Sparkles size={18} className="text-gold" /> {l("عناصر التحكم بالمصادر", "Source controls")}</h2>
          <div className="space-y-3">
            {[
              { key: "co_listening" as const, ar: "الاستماع المشترك", en: "Co-listening", dAr: "تسجيلات سمعها مستمعون شاركوا المستخدم تسجيلات أعجبه", dEn: "Tracks heard by listeners who share the user's played tracks" },
              { key: "content" as const, ar: "تشابه المحتوى", en: "Content similarity", dAr: "تشابه التصنيف والمقامات والمؤدين مع ذوق المستخدم", dEn: "Similarity of genre, maqamat and performers to the user's taste" },
              { key: "trending" as const, ar: "الرواج (احتياطي)", en: "Trending (fallback)", dAr: "الأعلى في درجة الاستماع المتلاشية لآخر 14 يوماً", dEn: "Top decaying listening score over the last 14 days" },
            ].map((row) => (
              <div key={row.key} className="flex items-start justify-between gap-3 rounded-2xl border border-line/70 bg-bg/35 px-3.5 py-3">
                <div><div className="text-sm font-bold">{l(row.ar, row.en)}</div><div className="mt-0.5 text-[11px] leading-5 text-muted">{l(row.dAr, row.dEn)}</div></div>
                <Toggle checked={sources[row.key]} onChange={(v) => setSources((prev) => ({ ...prev, [row.key]: v }))} label={row.en} />
              </div>
            ))}
            {!anySource && <p className="rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger">{l("يجب إبقاء مصدر واحد على الأقل مفعّلاً.", "At least one source must remain enabled.")}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={l("مدة صلاحية التوصيات (ساعات، 1–24)", "Recommendation TTL (hours, 1–24)")}><input type="number" min={1} max={24} className="input" value={ttl} onChange={(e) => setTtl(e.target.value)} /></Field>
              <Field label={l("نافذة الرواج (أيام، 7–30)", "Trending window (days, 7–30)")}><input type="number" min={7} max={30} className="input" value={windowDays} onChange={(e) => setWindowDays(e.target.value)} /></Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={saveSettings} loading={busy === "save"} disabled={!anySource} icon={<Save size={16} />}>{l("حفظ وإعادة البناء", "Save & rebuild")}</Button>
              <Button variant="secondary" onClick={rebuildRecs} loading={busy === "rebuild"} icon={<RefreshCw size={16} />}>{l("إعادة بناء التوصيات الآن", "Rebuild recommendations now")}</Button>
              <Button variant="secondary" onClick={rebuildTrending} loading={busy === "trending"} icon={<Activity size={16} />}>{l("إعادة حساب الرواج", "Recompute trending")}</Button>
            </div>
          </div>
        </section>
        <section className="panel p-5">
          <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><Database size={18} className="text-gold" /> {l("إحصاءات التخزين المؤقت", "Cache statistics")}</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-surface2/60 p-3.5"><div className="font-display text-2xl font-bold">{num(st.active_recommendations || 0, locale)}</div><div className="mt-0.5 text-[11px] text-muted">{l("توصية نشطة", "active recommendations")}</div></div>
            <div className="rounded-2xl bg-surface2/60 p-3.5"><div className="font-display text-2xl font-bold">{num(st.profiles || 0, locale)}</div><div className="mt-0.5 text-[11px] text-muted">{l("ملف مستخدم + مجهول", "profiles (users + anonymous)")}</div></div>
            <div className="rounded-2xl bg-surface2/60 p-3.5"><div className="font-display text-2xl font-bold">{num(st.expired_pending_rebuild || 0, locale)}</div><div className="mt-0.5 text-[11px] text-muted">{l("منتهية بانتظار إعادة البناء", "expired pending rebuild")}</div></div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {Object.entries(st.source_counts || {}).map(([k, v]: any) => <Badge key={k} tone="brand">{k}: {num(v, locale)}</Badge>)}
            {!(Object.keys(st.source_counts || {}).length) && <span className="text-xs text-muted">{l("لا توصيات مخزنة بعد — شغّل إعادة البناء.", "No cached recommendations yet — run a rebuild.")}</span>}
          </div>
          <div className="mt-4 text-[11px] text-muted">{l("آخر إعادة حساب للرواج", "Trending last rebuilt")}: {st.trending_last_rebuilt_at ? formatDateTime(st.trending_last_rebuilt_at, locale) : "—"} • {l("مدة الصلاحية", "TTL")}: {num(st.ttl_hours || 6, locale)} {l("ساعات", "hours")}</div>
          <h3 className="mb-2 mt-4 text-sm font-bold">{l("أعلى التسجيلات في الرواج الحالي", "Top tracks by current trending score")}</h3>
          <div className="space-y-1.5">
            {(data.top_trending || []).map((tr: any, i: number) => (
              <div key={tr.id} className="flex items-center gap-2.5 rounded-xl border border-line/60 bg-bg/30 px-3 py-2 text-xs">
                <span className="grid h-6 w-6 place-items-center rounded-lg bg-gold/15 font-bold text-gold">{num(i + 1, locale)}</span>
                <span className="min-w-0 flex-1 truncate font-semibold">{tr.title}</span>
                <span className="shrink-0 text-muted">{l("درجة", "score")} {num(Math.round((tr.trending_score || 0) * 100) / 100, locale)}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section className="panel overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-5 py-3.5">
          <div className="font-display text-lg font-bold">{l("سجل عمليات إعادة البناء", "Rebuild runs")}</div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px]">
              <Search size={14} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
              <input value={runQ} onChange={(e) => { setRunQ(e.target.value); setRunSelected(new Set()); }} className="input h-9 rounded-full ps-8 text-xs" placeholder={l("ابحث في السجل…", "Search runs…")} />
            </div>
            <select className="input h-9 w-auto rounded-full py-1.5 text-xs font-semibold" value={runStatus} onChange={(e) => { setRunStatus(e.target.value); setRunSelected(new Set()); }}>
              {runStatusOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </div>
        </div>
        <div className="p-3">
          <BulkActionBar count={selectedRunIds.length} onClear={() => setRunSelected(new Set())}>
            <Button size="sm" variant="secondary" onClick={copySelectedRuns} icon={<Copy size={14} />}>{l("نسخ بيانات المحدد", "Copy selected")}</Button>
          </BulkActionBar>
        </div>
        <table className="table-base min-w-[1040px]">
          <thead><tr>
            <th className="w-8"><SelectAllCheckbox checked={allRunsSelected} indeterminate={someRunsSelected} onChange={(c) => setRunSelected(c ? new Set(sortedRuns.map((r: any) => r.id)) : new Set())} label={l("تحديد كل النتائج المطابقة", "Select all matching results")} /></th>
            <SortableTh label="#" sortKey="id" sort={runSortKey} order={runOrder} onSort={toggleRunSort} />
            <SortableTh label={l("الحالة", "Status")} sortKey="status" sort={runSortKey} order={runOrder} onSort={toggleRunSort} />
            <SortableTh label={l("بدأت", "Started")} sortKey="started_at" sort={runSortKey} order={runOrder} onSort={toggleRunSort} />
            <SortableTh label={l("انتهت", "Finished")} sortKey="finished_at" sort={runSortKey} order={runOrder} onSort={toggleRunSort} />
            <SortableTh label={l("المستخدمون", "Users")} sortKey="users_count" sort={runSortKey} order={runOrder} onSort={toggleRunSort} />
            <SortableTh label={l("العناصر", "Items")} sortKey="items_count" sort={runSortKey} order={runOrder} onSort={toggleRunSort} />
            <th>{l("التفاصيل", "Detail")}</th>
          </tr>
          <ColumnFilterRow cells={runFilterDefs} values={runFilterValues} onChange={changeRunFilter} onClear={clearRunFilters} activeCount={runActiveFilterCount} />
          </thead>
          <tbody>
            {sortedRuns.map((r: any) => (
              <tr key={r.id} className={cn(runSelected.has(r.id) && "bg-gold/[0.06]")}>
                <td><input type="checkbox" className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]" checked={runSelected.has(r.id)} onChange={() => setRunSelected((prev) => { const n = new Set(prev); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })} aria-label={l("تحديد", "Select")} /></td>
                <td className="text-xs">{r.id}</td><td><Badge tone={r.status === "DONE" ? "success" : r.status === "FAILED" ? "danger" : "gold"}>{r.status}</Badge></td><td className="text-xs">{formatDateTime(r.started_at, locale)}</td><td className="text-xs">{r.finished_at ? formatDateTime(r.finished_at, locale) : "—"}</td><td className="text-xs">{num(r.users_count || 0, locale)}</td><td className="text-xs">{num(r.items_count || 0, locale)}</td><td className="max-w-[260px] truncate font-mono text-[10px] text-muted ltr" title={JSON.stringify(r.detail)}>{r.detail ? JSON.stringify(r.detail) : "—"}</td>
              </tr>
            ))}
            {!sortedRuns.length && <tr><td colSpan={8} className="py-6 text-center text-sm text-muted">{l("لا عمليات إعادة بناء مطابقة.", "No matching rebuild runs.")}</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}

// ===========================================================================
// Hadith reference corpora
// ===========================================================================
export function StaffHadithAdminPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [corpora, setCorpora] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [entries, setEntries] = useState<any | null>(null);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [eq, setEq] = useState("");
  const [epage, setEpage] = useState(1);
  const [corpusModal, setCorpusModal] = useState<any | null | "new">(null);
  const [cform, setCform] = useState<any>({});
  const [entryModal, setEntryModal] = useState<any | null | "new">(null);
  const [eform, setEform] = useState<any>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const eqTimer = useRef<number | null>(null);

  const loadCorpora = useCallback(async (selectId?: string) => {
    try {
      const d = await get("/api/staff/hadith/corpora");
      setCorpora(d.items || []);
      setSelected((prev) => selectId || prev || d.items?.[0]?.id || null);
    } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [toast, locale]);
  useEffect(() => { loadCorpora(); }, [loadCorpora]);

  const loadEntries = useCallback(async () => {
    if (!selected) { setEntries(null); return; }
    setEntriesLoading(true);
    try { setEntries(await get(`/api/staff/hadith/corpora/${selected}/entries?q=${encodeURIComponent(eq.trim())}&page=${epage}&per_page=25`)); } catch (e) { toast(errText(e, locale), "error"); } finally { setEntriesLoading(false); }
  }, [selected, eq, epage, toast, locale]);
  useEffect(() => {
    const tm = window.setTimeout(loadEntries, 250);
    return () => window.clearTimeout(tm);
  }, [loadEntries]);

  const openCorpus = (c: any | "new") => {
    setError(null); setCorpusModal(c);
    if (c === "new") setCform({ name_ar: "", name_en: "", description_ar: "", description_en: "", source_url: "", enabled: true });
    else setCform({ name_ar: c.name_ar, name_en: c.name_en, description_ar: c.description_ar, description_en: c.description_en, source_url: c.source_url, enabled: c.enabled });
  };
  const saveCorpus = async () => {
    setError(null);
    if (!String(cform.name_ar || "").trim()) return setError(l("اسم المجموعة بالعربية مطلوب.", "Arabic corpus name is required."));
    setBusy("corpus");
    try {
      if (corpusModal === "new") { const d = await post("/api/staff/hadith/corpora", cform); toast(l("أُنشئت مجموعة الحديث.", "Hadith corpus created."), "success"); await loadCorpora(d.corpus.id); }
      else { await patch(`/api/staff/hadith/corpora/${(corpusModal as any).id}`, cform); toast(l("حُدّثت المجموعة.", "Corpus updated."), "success"); await loadCorpora(); loadEntries(); }
      setCorpusModal(null);
    } catch (e) { setError(errText(e, locale)); } finally { setBusy(null); }
  };
  const deleteCorpus = async (c: any) => {
    if (!window.confirm(l(`حذف مجموعة «${c.name_ar}» وجميع مدخلاتها (${num(c.entry_count, locale)})؟ لن تتأثر التسجيلات المنشورة لكن محاذاة الكلمات المستقبلية لن تجد هذا المرجع.`, `Delete corpus “${c.name_ar}” and all ${c.entry_count} entries? Published tracks remain, but future lyrics alignment will not find this reference.`))) return;
    setBusy("delc");
    try { await del(`/api/staff/hadith/corpora/${c.id}`); toast(l("حُذفت المجموعة ومدخلاتها.", "Corpus and entries deleted."), "success"); if (selected === c.id) setSelected(null); loadCorpora(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const openEntry = (e: any | "new") => {
    setError(null); setEntryModal(e);
    if (e === "new") setEform({ book_ar: "", book_en: "", chapter_ar: "", chapter_en: "", number: "", text_ar: "", reference: "" });
    else setEform({ book_ar: e.book_ar, book_en: e.book_en || "", chapter_ar: e.chapter_ar, chapter_en: e.chapter_en || "", number: String(e.number), text_ar: e.text_ar, reference: e.reference || "" });
  };
  const saveEntry = async () => {
    setError(null);
    if (!String(eform.book_ar || "").trim() || !String(eform.chapter_ar || "").trim() || !String(eform.text_ar || "").trim() || !String(eform.number || "").trim()) return setError(l("الكتاب والباب ورقم الحديث والنص حقول مطلوبة.", "Book, chapter, hadith number and text are required."));
    setBusy("entry");
    try {
      if (entryModal === "new") await post(`/api/staff/hadith/corpora/${selected}/entries`, eform);
      else await patch(`/api/staff/hadith/entries/${(entryModal as any).id}`, eform);
      toast(l("حُفظ مدخل الحديث.", "Hadith entry saved."), "success");
      setEntryModal(null); loadEntries(); loadCorpora();
    } catch (e) { setError(errText(e, locale)); } finally { setBusy(null); }
  };
  const deleteEntry = async (e: any) => {
    if (!window.confirm(l(`حذف الحديث رقم ${num(e.number, locale)} (${e.book_ar} / ${e.chapter_ar})؟`, `Delete hadith ${e.number} (${e.book_ar} / ${e.chapter_ar})?`))) return;
    setBusy("dele");
    try { await del(`/api/staff/hadith/entries/${e.id}`); toast(l("حُذف المدخل.", "Entry deleted."), "success"); loadEntries(); loadCorpora(); } catch (err) { toast(errText(err, locale), "error"); } finally { setBusy(null); }
  };

  if (loading && !corpora.length) return <PageLoader />;
  return (
    <div className="space-y-5">
      <AdminHeader title={l("مراجع الحديث (المجموعات والمدخلات)", "Hadith reference corpora")} desc={l("تستخدم محاذاة الكلمات المسودات النصية من المجموعات المفعّلة: يُطابق كتاب الحديث في حقل الرواية/المرجع مع أسماء الفصول والأرقام في العنوان الفرعي. عند غياب أي مرجع مفعّل فقط يتراجع النظام إلى النسخ الصوتي الخام لتسجيلات الحديث.", "Lyrics alignment uses textual entries from enabled corpora: the Hadith book in the conductor/reference field is matched against chapter names and numbers in the subtitle/reference field. Only when no enabled reference exists does the system fall back to raw transcription for Hadith tracks.")} actions={<Button onClick={() => openCorpus("new")} icon={<Plus size={16} />}>{l("مجموعة جديدة", "New corpus")}</Button>} />
      <div className="grid gap-5 xl:grid-cols-[380px_minmax(0,1fr)]">
        <div className="space-y-3">
          {!corpora.length ? <EmptyState icon={<BookMarked size={26} />} title={l("لا توجد مجموعات حديث", "No Hadith corpora")} description={l("أنشئ مجموعة وأضف إليها الكتب والفصول والأحاديث.", "Create a corpus and add books, chapters and hadiths.")} /> : corpora.map((c: any) => (
            <article key={c.id} className={cn("panel cursor-pointer p-4 transition", selected === c.id ? "border-gold/60 ring-1 ring-gold/25" : "hover:border-gold/40")} onClick={() => { setSelected(c.id); setEpage(1); setEq(""); }}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5"><h3 className="font-display text-lg font-bold">{c.name_ar}</h3><Badge tone={c.enabled ? "success" : "muted"}>{c.enabled ? l("مفعّلة", "Enabled") : l("معطّلة", "Disabled")}</Badge></div>
                  {c.name_en && <div className="text-[11px] text-muted ltr">{c.name_en}</div>}
                  <p className="mt-1.5 line-clamp-2 text-xs leading-6 text-muted">{c.description_ar}</p>
                  <div className="mt-2 text-[11px] font-semibold text-gold">{countPhrase(c.entry_count, locale, "hadith")}{c.source_url ? <span className="ms-2 font-normal text-muted ltr">— {c.source_url}</span> : null}</div>
                </div>
                <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="btn-icon h-8 w-8" onClick={() => openCorpus(c)} title={t("edit")} aria-label={t("edit")}><Edit3 size={14} /></button>
                  <button type="button" className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" onClick={() => deleteCorpus(c)} title={t("delete")} aria-label={t("delete")}><Trash2 size={14} /></button>
                </div>
              </div>
            </article>
          ))}
        </div>
        <div className="min-w-0">
          {!selected ? <EmptyState icon={<BookMarked size={28} />} title={l("اختر مجموعة أو أنشئ واحدة", "Select or create a corpus")} /> : (
            <section className="panel overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 p-4">
                <div><h2 className="font-display text-lg font-bold">{l("مدخلات المجموعة", "Corpus entries")}</h2><p className="text-[11px] text-muted">{entries?.corpus?.name_ar}</p></div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative"><Search size={14} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" /><input value={eq} onChange={(e) => { setEq(e.target.value); setEpage(1); }} className="input h-9 rounded-full ps-8 text-xs" placeholder={l("ابحث في الكتاب/الباب/النص/الرقم…", "Search book/chapter/text/number…")} /></div>
                  <Button size="sm" onClick={() => openEntry("new")} icon={<Plus size={14} />}>{l("حديث جديد", "New entry")}</Button>
                </div>
              </div>
              {entriesLoading && !entries ? <div className="grid place-items-center py-12"><Spinner /></div> : !(entries?.items || []).length ? (
                <div className="p-8 text-center text-sm text-muted">{l("لا مدخلات بعد في هذه المجموعة. أضف الكتب والفصول والأحاديث لتستخدمها محاذاة الكلمات.", "No entries in this corpus yet. Add books, chapters and hadiths for lyrics alignment.")}</div>
              ) : (
                <div className="divide-y divide-line/60">
                  {entries.items.map((e: any) => (
                    <article key={e.id} className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <Badge tone="brand">{e.book_ar}</Badge><Badge tone="gold">{e.chapter_ar}</Badge><Badge tone="muted">{l("حديث", "Hadith")} {num(e.number, locale)}</Badge>
                            {e.reference && <span className="text-[11px] text-muted">{e.reference}</span>}
                          </div>
                          <p className="mt-2 text-[15px] leading-9 text-ink/90" dir="rtl">{e.text_ar}</p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          <button type="button" className="btn-icon h-8 w-8" onClick={() => openEntry(e)} title={t("edit")} aria-label={t("edit")}><Edit3 size={14} /></button>
                          <button type="button" className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" onClick={() => deleteEntry(e)} disabled={busy === "dele"} title={t("delete")} aria-label={t("delete")}><Trash2 size={14} /></button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
              {entries && entries.pages > 1 && <div className="flex items-center justify-center gap-2 border-t border-line/70 p-3"><Button size="sm" variant="secondary" disabled={epage <= 1} onClick={() => setEpage((p) => p - 1)}>{t("previous")}</Button><span className="text-xs text-muted">{num(epage, locale)} / {num(entries.pages, locale)}</span><Button size="sm" variant="secondary" disabled={epage >= entries.pages} onClick={() => setEpage((p) => p + 1)}>{t("next")}</Button></div>}
            </section>
          )}
        </div>
      </div>

      <Modal open={!!corpusModal} onClose={() => setCorpusModal(null)} title={corpusModal === "new" ? l("مجموعة حديث جديدة", "New Hadith corpus") : l("تعديل المجموعة", "Edit corpus")} size="lg" footer={<><Button variant="secondary" onClick={() => setCorpusModal(null)}>{t("cancel")}</Button><Button onClick={saveCorpus} loading={busy === "corpus"} icon={<Save size={16} />}>{t("save")}</Button></>}>
        <div className="space-y-4">
          <ErrorBanner message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الاسم بالعربية", "Arabic name")} required><input className="input" value={cform.name_ar || ""} onChange={(e) => setCform({ ...cform, name_ar: e.target.value })} maxLength={160} /></Field>
            <Field label={l("الاسم بالإنجليزية", "English name")}><input className="input ltr" dir="ltr" value={cform.name_en || ""} onChange={(e) => setCform({ ...cform, name_en: e.target.value })} maxLength={160} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الوصف بالعربية", "Arabic description")}><textarea className="input min-h-[76px]" value={cform.description_ar || ""} onChange={(e) => setCform({ ...cform, description_ar: e.target.value })} /></Field>
            <Field label={l("الوصف بالإنجليزية", "English description")}><textarea className="input min-h-[76px] ltr" dir="ltr" value={cform.description_en || ""} onChange={(e) => setCform({ ...cform, description_en: e.target.value })} /></Field>
          </div>
          <Field label={l("رابط المصدر (اختياري)", "Source URL (optional)")}><input className="input ltr" dir="ltr" value={cform.source_url || ""} onChange={(e) => setCform({ ...cform, source_url: e.target.value })} placeholder="https://sunnah.com/…" /></Field>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-line bg-bg/35 px-3.5 py-3 text-sm font-semibold"><span>{l("المجموعة مفعّلة لمحاذاة الكلمات (المعطّلة تُتجاهل)", "Corpus enabled for lyrics alignment (disabled corpora are ignored)")}</span><Toggle checked={!!cform.enabled} onChange={(v) => setCform({ ...cform, enabled: v })} label="enabled" /></label>
        </div>
      </Modal>
      <Modal open={!!entryModal} onClose={() => setEntryModal(null)} title={entryModal === "new" ? l("مدخل حديث جديد", "New Hadith entry") : l(`تعديل الحديث ${eform.number}`, `Edit hadith ${eform.number}`)} size="lg" footer={<><Button variant="secondary" onClick={() => setEntryModal(null)}>{t("cancel")}</Button><Button onClick={saveEntry} loading={busy === "entry"} icon={<Save size={16} />}>{t("save")}</Button></>}>
        <div className="space-y-4">
          <ErrorBanner message={error} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={l("الكتاب بالعربية", "Book (Arabic)")} required><input className="input" value={eform.book_ar || ""} onChange={(e) => setEform({ ...eform, book_ar: e.target.value })} maxLength={200} placeholder="كتاب الإيمان" /></Field>
            <Field label={l("الكتاب بالإنجليزية", "Book (English)")}><input className="input ltr" dir="ltr" value={eform.book_en || ""} onChange={(e) => setEform({ ...eform, book_en: e.target.value })} maxLength={200} /></Field>
            <Field label={l("الباب / الفصل بالعربية", "Chapter (Arabic)")} required><input className="input" value={eform.chapter_ar || ""} onChange={(e) => setEform({ ...eform, chapter_ar: e.target.value })} maxLength={200} placeholder="باب النصيحة" /></Field>
            <Field label={l("الباب / الفصل بالإنجليزية", "Chapter (English)")}><input className="input ltr" dir="ltr" value={eform.chapter_en || ""} onChange={(e) => setEform({ ...eform, chapter_en: e.target.value })} maxLength={200} /></Field>
            <Field label={l("رقم الحديث داخل الباب", "Hadith number in chapter")} required><input type="number" min={1} className="input ltr" dir="ltr" value={eform.number || ""} onChange={(e) => setEform({ ...eform, number: e.target.value })} /></Field>
            <Field label={l("التخريج / المرجع (اختياري)", "Reference (optional)")}><input className="input" value={eform.reference || ""} onChange={(e) => setEform({ ...eform, reference: e.target.value })} maxLength={300} placeholder="صحيح مسلم 55" /></Field>
          </div>
          <Field label={l("نص الحديث بالعربية (يُستخدم في المحاذاة والمسودات)", "Hadith Arabic text (used for alignment & drafts)")} required><textarea className="input min-h-[160px] font-amiri text-xl leading-[2.1]" dir="rtl" value={eform.text_ar || ""} onChange={(e) => setEform({ ...eform, text_ar: e.target.value })} maxLength={8000} /></Field>
        </div>
      </Modal>
    </div>
  );
}

// ===========================================================================
// System settings
// ===========================================================================
export function StaffSettingsPage() {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [data, setData] = useState<any | null>(null);
  const [vals, setVals] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [outboxQ, setOutboxQ] = useState("");
  const [outboxStatus, setOutboxStatus] = useState("");
  const [outboxChannel, setOutboxChannel] = useState("");
  const [outboxFilters, setOutboxFilters] = useState<Record<string, string>>({});
  const [outboxData, setOutboxData] = useState<any | null>(null);
  const [outboxLoading, setOutboxLoading] = useState(true);
  const [outboxPage, setOutboxPage] = useState(1);
  const [outboxSort, setOutboxSort] = useState("created_at");
  const [outboxOrder, setOutboxOrder] = useState<"asc" | "desc">("desc");
  const [outboxSelected, setOutboxSelected] = useState<Set<string>>(new Set());
  const [selectingOutboxAll, setSelectingOutboxAll] = useState(false);
  const debouncedOutboxFilters = useDebouncedValue(outboxFilters, 300);
  const debouncedOutboxQ = useDebouncedValue(outboxQ, 300);
  const load = useCallback(async () => {
    try { const d = await get("/api/staff/settings"); setData(d); setVals(d.values || {}); } catch (e) { toast(errText(e, locale), "error"); } finally { setLoading(false); }
  }, [toast, locale]);
  useEffect(() => { load(); }, [load]);

  // Outbox table: server-side pagination, per-column filters and select-all-matching.
  const outboxFilterParams = useMemo(() => {
    const f = debouncedOutboxFilters;
    const params: Record<string, any> = {
      q: debouncedOutboxQ.trim(),
      channel: outboxChannel,
      status: outboxStatus,
      recipient: (f.recipient || "").trim(),
      subject: (f.subject || "").trim(),
      note: (f.note || "").trim(),
    };
    const createdRange = parseDateFilter(f.created || "");
    if (createdRange?.from) params.created_from = createdRange.from.toISOString();
    if (createdRange?.to) params.created_to = createdRange.to.toISOString();
    const sentRange = parseDateFilter(f.sent || "");
    if (sentRange?.from) params.sent_from = sentRange.from.toISOString();
    if (sentRange?.to) params.sent_to = sentRange.to.toISOString();
    return params;
  }, [debouncedOutboxQ, outboxChannel, outboxStatus, debouncedOutboxFilters]);
  const loadOutbox = useCallback(async () => {
    setOutboxLoading(true);
    try {
      const d = await get(`/api/staff/outbox${qs({ ...outboxFilterParams, sort: outboxSort, order: outboxOrder, page: outboxPage, per_page: 20 })}`);
      setOutboxData(d);
      if (d?.pages && outboxPage > d.pages) setOutboxPage(d.pages);
    } catch (e) { toast(errText(e, locale), "error"); } finally { setOutboxLoading(false); }
  }, [outboxFilterParams, outboxSort, outboxOrder, outboxPage, toast, locale]);
  useEffect(() => { loadOutbox(); }, [loadOutbox]);
  useEffect(() => { setOutboxSelected(new Set()); }, [outboxFilterParams]);
  const outboxItems = outboxData?.items || [];
  const outboxTotal = typeof outboxData?.total === "number" ? outboxData.total : outboxItems.length;
  const outboxSelectedIds = Array.from(outboxSelected);
  const allOutboxSelected = outboxItems.length > 0 && outboxItems.every((o: any) => outboxSelected.has(o.id));
  const someOutboxSelected = outboxSelected.size > 0 && !allOutboxSelected;
  const allOutboxMatchingSelected = outboxTotal > 0 && outboxSelected.size >= outboxTotal && allOutboxSelected;
  const toggleOutboxSort = (key: string) => {
    if (outboxSort === key) setOutboxOrder((o) => (o === "asc" ? "desc" : "asc"));
    else {
      setOutboxSort(key);
      setOutboxOrder(key === "created_at" || key === "sent_at" ? "desc" : "asc");
    }
    setOutboxPage(1);
  };
  const outboxDateHint = l("YYYY-MM-DD أو >=YYYY-MM-DD أو <=YYYY-MM-DD أو A..B (الشهر والسنة مسموحان)", "YYYY-MM-DD, >=YYYY-MM-DD, <=YYYY-MM-DD or A..B (month/year allowed)");
  const outboxFilterDefs: Record<string, ColumnFilterDef<any>> = {
    channel: {
      key: "channel",
      type: "select",
      label: l("تصفية بالقناة", "Filter by channel"),
      options: [{ value: "", label: l("كل القنوات", "All channels") }, { value: "email", label: l("بريد", "Email") }, { value: "sms", label: "SMS" }],
      values: (o) => o.channel,
    },
    recipient: { key: "recipient", type: "text", label: l("تصفية بالمستلم", "Filter by recipient"), placeholder: l("المستلم", "Recipient"), values: (o) => o.recipient },
    subject: { key: "subject", type: "text", label: l("تصفية بالموضوع", "Filter by subject"), placeholder: l("الموضوع", "Subject"), values: (o) => o.subject },
    status: {
      key: "status",
      type: "select",
      label: l("تصفية بالحالة", "Filter by status"),
      options: [
        { value: "", label: l("كل الحالات", "All statuses") },
        { value: "QUEUED", label: l("بالانتظار", "Queued") },
        { value: "SENT", label: l("مرسلة", "Sent") },
        { value: "SKIPPED", label: l("متخطاة", "Skipped") },
        { value: "FAILED", label: l("فاشلة", "Failed") },
      ],
      values: (o) => o.status,
    },
    created: { key: "created", type: "date", label: l("تصفية بتاريخ الإنشاء", "Filter by created date"), placeholder: "YYYY-MM-DD", title: outboxDateHint, values: (o) => o.created_at },
    sent: { key: "sent", type: "date", label: l("تصفية بتاريخ الإرسال", "Filter by sent date"), placeholder: "YYYY-MM-DD", title: outboxDateHint, values: (o) => o.sent_at },
    note: { key: "note", type: "text", label: l("تصفية بملاحظة الخطأ", "Filter by note"), placeholder: l("الملاحظة/الخطأ", "Note / error"), values: (o) => o.error },
  };
  const outboxFilterCells: FilterCellDef[] = [
    outboxFilterDefs.channel,
    outboxFilterDefs.recipient,
    outboxFilterDefs.subject,
    outboxFilterDefs.status,
    outboxFilterDefs.created,
    outboxFilterDefs.sent,
    outboxFilterDefs.note,
  ];
  const outboxFilterValues: Record<string, string> = { ...outboxFilters, channel: outboxChannel, status: outboxStatus };
  const outboxActiveFilterCount = Object.values(outboxFilterDefs).filter((def) => filterActive(def, outboxFilterValues[def.key])).length;
  const changeOutboxFilter = (key: string, value: string) => {
    if (key === "channel") setOutboxChannel(value);
    else if (key === "status") setOutboxStatus(value);
    else setOutboxFilters((prev) => ({ ...prev, [key]: value }));
    setOutboxPage(1);
  };
  const clearOutboxFilters = () => {
    setOutboxFilters({});
    setOutboxChannel("");
    setOutboxStatus("");
    setOutboxPage(1);
  };
  const selectAllOutboxMatching = async () => {
    if (selectingOutboxAll) return;
    setSelectingOutboxAll(true);
    try {
      const d = await get(`/api/staff/outbox${qs({ ...outboxFilterParams, include_ids: 1, page: 1, per_page: 1 })}`);
      setOutboxSelected(new Set<string>(d.ids || []));
    } catch (e) { toast(errText(e, locale), "error"); } finally { setSelectingOutboxAll(false); }
  };
  const bulkDeleteOutbox = async () => {
    const ids = Array.from(outboxSelected);
    if (!ids.length) return;
    if (!window.confirm(l(`حذف ${countPhrase(ids.length, "ar", "message")} من سجل صندوق الصادر؟`, `Delete ${countPhrase(ids.length, "en", "message")} from the outbox history?`))) return;
    setBusy("outbox-delete");
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/outbox/bulk", ids, { action: "delete" }, 200));
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      toast(l(`حُذفت ${countPhrase(d.deleted, "ar", "message")} من صندوق الصادر.${failed ? ` فشل ${num(failed, locale)}.` : ""}`, `Deleted ${countPhrase(d.deleted, "en", "message")} from the outbox.${failed ? ` ${failed} failed.` : ""}`), failed ? "info" : "success");
      setOutboxSelected(new Set());
      load();
      loadOutbox();
    } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const set = (k: string, v: any) => setVals((prev) => ({ ...prev, [k]: v }));
  const fields: { key: string; ar: string; en: string; descAr: string; descEn: string; type: "int" | "bool" }[] = [
    { key: "analytics_retention_days", ar: "مدة الاحتفاظ بالتحليلات (أيام)", en: "Analytics retention (days)", descAr: "حذف أحداث التحليلات الأقدم تلقائياً.", descEn: "Automatically purge analytics events older than this.", type: "int" },
    { key: "errors_retention_days", ar: "مدة الاحتفاظ بتقارير الأخطاء (أيام)", en: "Error reports retention (days)", descAr: "حذف مجموعات الأخطاء التي لم تتكرر خلال المدة.", descEn: "Purge error groups not seen within this window.", type: "int" },
    { key: "audit_retention_days", ar: "مدة الاحتفاظ بسجل التدقيق (أيام)", en: "Audit trail retention (days)", descAr: "سجل التدقيق يبقى بعد حذف الفاعل حتى انقضاء المدة.", descEn: "Audit entries survive actor deletion until this retention expires.", type: "int" },
    { key: "listening_retention_days", ar: "مدة الاحتفاظ بأحداث الاستماع (أيام)", en: "Listening events retention (days)", descAr: "تُستخدم للرواج والتوصيات ثم تُحذف.", descEn: "Used for trending and recommendations, then purged.", type: "int" },
    { key: "download_copy_days", ar: "مدة الاحتفاظ بنسخ التنزيل (أيام)", en: "Download copy retention (days)", descAr: "حذف نسخ التنزيل الخاصة القديمة تلقائياً.", descEn: "Automatically remove old per-user download copies.", type: "int" },
    { key: "download_ttl_minutes", ar: "صلاحية روابط التنزيل (دقائق)", en: "Download link TTL (minutes)", descAr: "مدة صلاحية الرابط الموقّع المؤقت للتنزيل.", descEn: "Lifetime of the time-limited signed download URL.", type: "int" },
    { key: "recs_ttl_hours", ar: "مدة صلاحية التوصيات (ساعات)", en: "Recommendation TTL (hours)", descAr: "تنتهي التوصيات المخزنة بعدها وتُعاد بناؤها.", descEn: "Cached recommendations expire after this and are rebuilt.", type: "int" },
    { key: "trending_window_days", ar: "نافذة الرواج المتلاشي (أيام)", en: "Decaying trending window (days)", descAr: "نصف عمر 7 أيام داخل النافذة.", descEn: "Scores decay with a 7-day half-life inside this window.", type: "int" },
    { key: "lyrics_auto_generate", ar: "توليد مسودة الكلمات تلقائياً بعد نجاح المعالجة", en: "Auto-generate lyrics draft after processing", descAr: "لا يُعتمد تلقائياً؛ يُنشئ مسودة فقط لمراجعة القُرّاء.", descEn: "Never auto-approved; creates a draft for reader review only.", type: "bool" },
    { key: "rec_source_co_listening", ar: "مصدر التوصيات: الاستماع المشترك", en: "Recommendation source: co-listening", descAr: "استخدم إشارات المستمعين المشتركين.", descEn: "Use co-listening signals.", type: "bool" },
    { key: "rec_source_content", ar: "مصدر التوصيات: تشابه المحتوى", en: "Recommendation source: content similarity", descAr: "استخدم التصنيف والمقامات والمؤدين.", descEn: "Use genre, maqamat and performer affinity.", type: "bool" },
    { key: "rec_source_trending", ar: "مصدر التوصيات: الرواج", en: "Recommendation source: trending", descAr: "استخدم درجة الرواج المتلاشي كخيار احتياطي.", descEn: "Use decaying trending score as fallback.", type: "bool" },
  ];
  const save = async () => {
    setBusy("save");
    const payload: Record<string, any> = {};
    for (const f of fields) {
      if (f.type === "int") payload[f.key] = parseInt(String(vals[f.key]), 10);
      else payload[f.key] = !!vals[f.key];
    }
    try { const d = await patch("/api/staff/settings", payload); setData(d.settings); setVals(d.settings.values); toast(l("حُفظت إعدادات النظام وسُجّلت في سجل التدقيق.", "System settings saved and audited."), "success"); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const sweep = async () => {
    setBusy("sweep");
    try { const d = await post("/api/staff/maintenance/retention", {}); toast(l("نُفّذ تنظيف الاحتفاظ: " + Object.entries(d.counts || {}).map(([k, v]) => `${k}: ${v}`).join("، "), "Retention sweep: " + Object.entries(d.counts || {}).map(([k, v]) => `${k}: ${v}`).join(", ")), "success"); load(); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  const drain = async () => {
    setBusy("drain");
    try { const d = await post("/api/staff/maintenance/outbox", {}); toast(l(`أُضيف إرسال صندوق الصادر إلى المهام (${d.job_id}).`, `Outbox delivery queued (job ${d.job_id}).`), "success"); } catch (e) { toast(errText(e, locale), "error"); } finally { setBusy(null); }
  };
  if (loading && !data) return <PageLoader />;
  if (!data) return <EmptyState title={t("error_generic")} />;
  const sys = data.system || {};
  const pk = sys.public_key || {};
  const outbox = data.outbox || {};
  return (
    <div className="space-y-5">
      <AdminHeader title={l("إعدادات النظام", "System settings")} desc={l("إعدادات تشغيلية شاملة: مدد الاحتفاظ للتحليلات والأخطاء والتدقيق والاستماع ونسخ التنزيل، وروابط التنزيل، ومصادر التوصيات، وتوليد الكلمات التلقائي. كل تغيير يُسجَّل في سجل التدقيق.", "Operational settings: retention for analytics, errors, audit, listening and download copies; download link TTL; recommendation sources; automatic lyrics drafting. Every change is recorded in the audit log.")} actions={<><Button variant="secondary" onClick={sweep} loading={busy === "sweep"} icon={<Trash2 size={15} />}>{l("تنفيذ تنظيف الاحتفاظ الآن", "Run retention sweep now")}</Button><Button variant="secondary" onClick={drain} loading={busy === "drain"} icon={<RefreshCw size={15} />}>{l("إرسال صندوق الصادر", "Drain notification outbox")}</Button><Button onClick={save} loading={busy === "save"} icon={<Save size={16} />}>{l("حفظ الإعدادات", "Save settings")}</Button></>} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section className="panel p-5">
          <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><SettingsIcon size={18} className="text-gold" /> {l("الإعدادات القابلة للتغيير", "Configurable settings")}</h2>
          <div className="space-y-3">
            {fields.map((f) => (
              <div key={f.key} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/70 bg-bg/35 px-3.5 py-3">
                <div className="min-w-0 flex-1"><div className="text-sm font-bold">{l(f.ar, f.en)}</div><div className="mt-0.5 text-[11px] leading-5 text-muted">{l(f.descAr, f.descEn)}</div><div className="mt-0.5 font-mono text-[10px] text-muted ltr">{f.key}</div></div>
                {f.type === "bool" ? <Toggle checked={!!vals[f.key]} onChange={(v) => set(f.key, v)} label={f.en} /> : (
                  <div className="flex items-center gap-1.5">
                    <input type="number" min={data.rules?.[f.key]?.min} max={data.rules?.[f.key]?.max} value={vals[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} className="input h-9 w-24 rounded-xl px-3 py-1.5 text-sm font-bold" />
                    <span className="text-[10px] text-muted ltr">{data.rules?.[f.key]?.min}–{data.rules?.[f.key]?.max}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
        <div className="space-y-5">
          <section className="panel p-5">
            <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><Database size={18} className="text-gold" /> {l("معلومات النظام (للقراءة فقط)", "Read-only system info")}</h2>
            <dl className="space-y-2 text-xs">
              {[
                [l("البيئة", "Environment"), `${sys.env}${sys.production ? ` (${l("إنتاج", "production")})` : ` (${l("غير إنتاج — noindex", "non-production — noindex")})`}`],
                [l("وضع البريد", "Email mode"), sys.email_mode === "smtp" ? l("SMTP مُضبط", "SMTP configured") : l("وضع السجل (بدون SMTP)", "Log mode (no SMTP)")],
                [l("روابط التطوير", "Development links"), sys.dev_links_enabled ? l("مفعّلة (تُعرض للمسؤول فقط)", "Enabled (shown to admin only)") : l("معطّلة", "Disabled")],
                [l("SMS", "SMS"), sys.sms_configured ? l("مُضبط", "Configured") : l("غير مُضبط", "Not configured")],
                [l("Google", "Google sign-in"), sys.google_configured ? l("مُضبط", "Configured") : l("غير مُضبط", "Not configured")],
                [l("نموذج Whisper للقرآن", "Quran Whisper model"), sys.whisper_quran_configured ? l("متوفر", "Available") : l("غير متوفر", "Not available")],
                [l("نموذج Whisper العام", "General Whisper model"), sys.whisper_general_configured ? l("متوفر", "Available") : l("غير متوفر", "Not available")],
                [l("fpcalc (Chromaprint)", "fpcalc (Chromaprint)"), sys.fpcalc_installed ? l("مثبّت", "Installed") : l("غير مثبّت (بصمة طيفية بديلة)", "Not installed (spectral fallback)")],
                [l("حدود الرفع", "Upload limits"), `${sys.upload_max_mb} ${l("م.ب", "MB")} • ${countPhrase(sys.max_batch_files, locale, "file")} ${l("لكل دفعة للمراجعين (غير محدود للمدير)", "per batch for reviewers (unlimited for admin)")} • ${countPhrase(sys.max_playlist_items, locale, "item")} ${l("لكل قائمة", "per playlist")} • ${countPhrase(sys.max_section_items, locale, "item")} ${l("لكل قسم", "per section")}`],
              ].map(([k, v]: any) => <div key={k} className="flex justify-between gap-3 border-b border-line/50 pb-2 last:border-0"><dt className="shrink-0 font-semibold text-muted">{k}</dt><dd className="text-end leading-6 text-ink/85">{v}</dd></div>)}
            </dl>
          </section>
          <section className="panel p-5">
            <h2 className="mb-3 flex items-center gap-2 font-display text-lg font-bold"><KeyRound size={18} className="text-gold" /> {l("مفتاح التوقيع العام", "Public signing key")}</h2>
            <dl className="space-y-2 text-xs">
              <div><dt className="font-semibold text-muted">{l("الخوارزمية", "Algorithm")}</dt><dd>{pk.algorithm}</dd></div>
              <div><dt className="font-semibold text-muted">{l("معرّف المفتاح", "Key ID")}</dt><dd className="font-mono text-[11px] ltr">{pk.key_id}</dd></div>
              <div><dt className="font-semibold text-muted">{l("البصمة", "Fingerprint")}</dt><dd className="break-all font-mono text-[11px] ltr">{pk.fingerprint}</dd></div>
              <div><dt className="font-semibold text-muted">{l("المفتاح العام (Base64)", "Public key (Base64)")}</dt><dd className="break-all font-mono text-[11px] ltr">{pk.public_key_base64}</dd></div>
            </dl>
            <p className="mt-2 text-[11px] leading-6 text-muted">{l("المفتاح الخاص يبقى على الخادم فقط. انشره للتحقق المستقل: /api/verify/public-key", "The private key never leaves the server. Publish the public key for independent verification: /api/verify/public-key")}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">{Object.entries(outbox).map(([k, v]: any) => <Badge key={k} tone={k === "FAILED" ? "danger" : k === "SENT" ? "success" : k === "QUEUED" ? "gold" : "muted"}>{k}: {num(v, locale)}</Badge>)}</div>
          </section>
        </div>
      </div>
      <section className="panel overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-5 py-3.5">
          <div className="font-display text-lg font-bold">{l("رسائل صندوق الصادر (بريد/SMS)", "Outbox messages (email/SMS)")}</div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px]">
              <Search size={14} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" />
              <input value={outboxQ} onChange={(e) => { setOutboxQ(e.target.value); setOutboxPage(1); }} className="input h-9 rounded-full ps-8 text-xs" placeholder={l("ابحث في المستلم أو الموضوع…", "Search recipient or subject…")} />
            </div>
            <select className="input h-9 w-auto rounded-full py-1.5 text-xs font-semibold" value={outboxChannel} onChange={(e) => { setOutboxChannel(e.target.value); setOutboxPage(1); }}>
              {(outboxFilterDefs.channel.options || []).map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
            <select className="input h-9 w-auto rounded-full py-1.5 text-xs font-semibold" value={outboxStatus} onChange={(e) => { setOutboxStatus(e.target.value); setOutboxPage(1); }}>
              {(outboxFilterDefs.status.options || []).map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </div>
        </div>
        <div className="p-3">
          <BulkActionBar
            count={outboxSelectedIds.length}
            onClear={() => setOutboxSelected(new Set())}
            total={outboxTotal}
            allMatching={allOutboxMatchingSelected}
            onSelectAll={selectAllOutboxMatching}
            selectingAll={selectingOutboxAll}
          >
            <Button size="sm" variant="danger" onClick={bulkDeleteOutbox} loading={busy === "outbox-delete"} icon={<Trash2 size={14} />}>{l("حذف المحدد من السجل", "Delete selected from history")}</Button>
          </BulkActionBar>
        </div>
        <table className="table-base min-w-[1120px]">
          <thead><tr>
            <th className="w-8"><SelectAllCheckbox checked={allOutboxSelected} indeterminate={someOutboxSelected} onChange={(c) => setOutboxSelected(c ? new Set(outboxItems.map((o: any) => o.id)) : new Set())} label={l("تحديد الكل في الصفحة", "Select all on page")} /></th>
            <SortableTh label={l("القناة", "Channel")} sortKey="channel" sort={outboxSort} order={outboxOrder} onSort={toggleOutboxSort} />
            <SortableTh label={l("المستلم", "Recipient")} sortKey="recipient" sort={outboxSort} order={outboxOrder} onSort={toggleOutboxSort} />
            <SortableTh label={l("الموضوع", "Subject")} sortKey="subject" sort={outboxSort} order={outboxOrder} onSort={toggleOutboxSort} />
            <SortableTh label={l("الحالة", "Status")} sortKey="status" sort={outboxSort} order={outboxOrder} onSort={toggleOutboxSort} />
            <SortableTh label={l("أُنشئ", "Created")} sortKey="created_at" sort={outboxSort} order={outboxOrder} onSort={toggleOutboxSort} />
            <SortableTh label={l("أُرسل", "Sent")} sortKey="sent_at" sort={outboxSort} order={outboxOrder} onSort={toggleOutboxSort} />
            <th>{l("ملاحظة", "Note")}</th>
          </tr>
          <ColumnFilterRow cells={outboxFilterCells} values={outboxFilterValues} onChange={changeOutboxFilter} onClear={clearOutboxFilters} activeCount={outboxActiveFilterCount} />
          </thead>
          <tbody>
            {outboxItems.map((o: any) => (
              <tr key={o.id} className={cn(outboxSelected.has(o.id) && "bg-gold/[0.06]")}>
                <td><input type="checkbox" className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]" checked={outboxSelected.has(o.id)} onChange={() => setOutboxSelected((prev) => { const n = new Set(prev); n.has(o.id) ? n.delete(o.id) : n.add(o.id); return n; })} aria-label={l("تحديد", "Select")} /></td>
                <td><Badge tone={o.channel === "sms" ? "gold" : "brand"}>{o.channel.toUpperCase()}</Badge></td>
                <td className="font-mono text-[11px] ltr" dir="ltr">{o.recipient}</td>
                <td className="max-w-[240px] truncate text-xs">{o.subject || "—"}</td>
                <td><Badge tone={o.status === "SENT" ? "success" : o.status === "FAILED" ? "danger" : o.status === "QUEUED" ? "gold" : "muted"}>{o.status}</Badge></td>
                <td className="whitespace-nowrap text-xs">{formatDateTime(o.created_at, locale)}</td>
                <td className="whitespace-nowrap text-xs">{o.sent_at ? formatDateTime(o.sent_at, locale) : "—"}</td>
                <td className="max-w-[220px] truncate text-[11px] text-muted ltr" title={o.error || ""}>{o.error || "—"}</td>
              </tr>
            ))}
            {!outboxItems.length && (
              <tr>
                <td colSpan={8} className="py-6 text-center text-sm text-muted">
                  {outboxLoading ? l("جارٍ تحميل الرسائل…", "Loading messages…") : l("لا رسائل مطابقة في صندوق الصادر.", "No matching outbox messages.")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {outboxData && outboxData.pages > 1 && (
          <div className="flex items-center justify-center gap-2 border-t border-line/70 p-3">
            <Button size="sm" variant="secondary" disabled={outboxPage <= 1} onClick={() => setOutboxPage((p) => p - 1)}>{t("previous")}</Button>
            <span className="text-xs text-muted">{l(`صفحة ${num(outboxPage, locale)} من ${num(outboxData.pages, locale)} • الإجمالي ${num(outboxTotal, locale)}`, `Page ${outboxPage} of ${outboxData.pages} • ${outboxTotal} total`)}</span>
            <Button size="sm" variant="secondary" disabled={outboxPage >= outboxData.pages} onClick={() => setOutboxPage((p) => p + 1)}>{t("next")}</Button>
          </div>
        )}
      </section>
    </div>
  );
}
