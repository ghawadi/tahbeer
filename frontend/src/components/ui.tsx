import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, ChevronRight, ImageOff, Loader2, SearchX, X } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { initials, num } from "../lib/format";

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Buttons / badges / small primitives
// ---------------------------------------------------------------------------
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "gold" | "danger";
  size?: "sm" | "md";
  loading?: boolean;
  icon?: React.ReactNode;
};

export function Button({ variant = "primary", size = "md", loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  const cls = variant === "primary" ? "btn-primary" : variant === "secondary" ? "btn-secondary" : variant === "ghost" ? "btn-ghost" : variant === "gold" ? "btn-gold" : "btn-danger";
  return (
    <button className={cn(cls, size === "sm" && "btn-sm", className)} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 size={16} className="animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ className, children, label, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button className={cn("btn-icon", className)} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function Badge({ tone = "brand", children, className }: { tone?: "brand" | "gold" | "danger" | "success" | "muted"; children: React.ReactNode; className?: string }) {
  const map = { brand: "badge-brand", gold: "badge-gold", danger: "badge-danger", success: "badge-success", muted: "badge-muted" };
  return <span className={cn("badge", map[tone], className)}>{children}</span>;
}

export function Spinner({ size = 20, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cn("animate-spin text-brand", className)} />;
}

export function PageLoader({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-muted">
      <Spinner size={30} />
      <span className="text-sm">{label || t("loading")}</span>
    </div>
  );
}

export function EmptyState({ icon, title, description, action, className }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("panel flex flex-col items-center justify-center gap-3 px-6 py-12 text-center", className)}>
      <div className="grid h-14 w-14 place-items-center rounded-2xl bg-surface2 text-gold">{icon || <SearchX size={26} />}</div>
      <h3 className="font-display text-xl font-bold">{title}</h3>
      {description && <p className="max-w-md text-sm leading-6 text-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton", className)} />;
}

export function Field({ label, hint, error, required, children, className, group }: { label?: string; hint?: string; error?: string; required?: boolean; children: React.ReactNode; className?: string; group?: boolean }) {
  const Wrapper: any = group ? "div" : "label";
  return (
    <Wrapper className={cn("block", className)}>
      {label && (
        <span className="label">
          {label} {required && <span className="text-danger">*</span>}
        </span>
      )}
      {children}
      {hint && !error && <span className="mt-1 block text-[11px] leading-5 text-muted">{hint}</span>}
      {error && <span className="mt-1 block text-[11px] font-medium text-danger">{error}</span>}
    </Wrapper>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition", checked ? "border-brand bg-brand" : "border-line bg-surface2", disabled && "opacity-50")}
      dir="ltr"
    >
      <span className={cn("inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200", checked ? "translate-x-[23px]" : "translate-x-[3px]")} />
    </button>
  );
}

export function Tabs({ tabs, value, onChange, className }: { tabs: { id: string; label: string; count?: number }[]; value: string; onChange: (id: string) => void; className?: string }) {
  const { locale, l } = useI18n();
  return (
    <div className={cn("no-scrollbar flex gap-1 overflow-x-auto rounded-2xl border border-line bg-surface/70 p-1", className)} role="tablist">
      {tabs.map((tb) => (
        <button
          key={tb.id}
          role="tab"
          aria-selected={value === tb.id}
          onClick={() => onChange(tb.id)}
          className={cn("relative flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition", value === tb.id ? "bg-brand text-white shadow-soft dark:text-[#041817]" : "text-muted hover:bg-surface2 hover:text-ink")}
        >
          {tb.label}
          {tb.count !== undefined && <span className={cn("rounded-full px-1.5 py-0.5 text-[10px]", value === tb.id ? "bg-white/20" : "bg-surface2")}>{num(tb.count, locale)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (p: number) => void }) {
  const { locale, l, isRTL } = useI18n();
  if (pages <= 1) return null;
  const list: (number | "…")[] = [];
  const add = (p: number | "…") => list.push(p);
  add(1);
  for (let p = page - 1; p <= page + 1; p++) {
    if (p > 1 && p < pages) add(p);
  }
  if (pages > 1) add(pages);
  const cleaned: (number | "…")[] = [];
  for (const item of list) {
    if (item === "…") continue;
    const last = cleaned[cleaned.length - 1];
    if (typeof last === "number" && typeof item === "number" && item - last > 1) cleaned.push("…");
    cleaned.push(item);
  }
  const PrevIcon = isRTL ? ChevronRight : ChevronLeft;
  const NextIcon = isRTL ? ChevronLeft : ChevronRight;
  return (
    <nav className="mt-8 flex flex-wrap items-center justify-center gap-1.5" aria-label={l("ترقيم الصفحات", "Pagination")}>
      <button className="btn-icon h-9 w-9" disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label={l("السابق", "Previous")}>
        <PrevIcon size={17} />
      </button>
      {cleaned.map((it, i) =>
        it === "…" ? (
          <span key={`e${i}`} className="px-1 text-muted">…</span>
        ) : (
          <button key={it} onClick={() => onChange(it)} className={cn("h-9 min-w-9 rounded-full px-3 text-sm font-semibold transition", it === page ? "bg-brand text-white dark:text-[#041817]" : "border border-line bg-surface hover:bg-surface2")}>
            {num(it, locale)}
          </button>
        )
      )}
      <button className="btn-icon h-9 w-9" disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label={l("التالي", "Next")}>
        <NextIcon size={17} />
      </button>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Modal / Drawer
// ---------------------------------------------------------------------------
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
  className,
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "full";
  className?: string;
}) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  const maxW = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl", full: "max-w-[min(1400px,96vw)]" }[size];
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[200] flex items-end justify-center p-0 sm:items-center sm:p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, y: 28, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 320, damping: 30 }}
            className={cn("relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-surface shadow-lift sm:rounded-3xl", maxW, className)}
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div className="font-display text-lg font-bold">{title}</div>
              <button className="btn-icon h-9 w-9" onClick={onClose} aria-label={t("close")}>
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-bg/40 px-5 py-3.5">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Drawer({ open, onClose, title, children, footer, widthClass = "max-w-md" }: { open: boolean; onClose: () => void; title?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; widthClass?: string }) {
  const { t, isRTL } = useI18n();
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[200] flex" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={onClose} />
          <motion.aside
            initial={{ x: isRTL ? "-100%" : "100%" }}
            animate={{ x: 0 }}
            exit={{ x: isRTL ? "-100%" : "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 34 }}
            className={cn("relative z-10 flex h-full w-[92vw] flex-col border-line bg-surface shadow-lift", widthClass, isRTL ? "me-auto border-e" : "ms-auto border-s")}
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="font-display text-lg font-bold">{title}</div>
              <button className="btn-icon h-9 w-9" onClick={onClose} aria-label={t("close")}>
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">{footer}</div>}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ---------------------------------------------------------------------------
// Cover art with graceful generated fallback
// ---------------------------------------------------------------------------
const COVER_PALETTES = [
  ["#052e2d", "#0f6258", "#e8c37a"],
  ["#0a1533", "#24437c", "#f4d28c"],
  ["#3c2410", "#a66a34", "#ffe6b8"],
  ["#3a1427", "#8a3554", "#ffd3a8"],
  ["#160f3a", "#3d2f95", "#e8c37a"],
  ["#05262d", "#0d7782", "#ffe0a0"],
  ["#3e1c04", "#b55f15", "#ffe8b0"],
  ["#14212c", "#4a6075", "#f0cf8e"],
];

function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export function Cover({ track, src, title, className, rounded = "rounded-2xl", showPattern = true, iconSize = 26 }: { track?: any; src?: string | null; title?: string; className?: string; rounded?: string; showPattern?: boolean; iconSize?: number }) {
  const url = src !== undefined ? src : track?.artwork_url;
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const id = track?.id || title || "tahbeer";
  const pal = COVER_PALETTES[hashString(id) % COVER_PALETTES.length];
  const initial = (track?.genre?.name_ar || track?.audio_type?.name_ar || title || "ت").trim().slice(0, 1);
  return (
    <div className={cn("relative aspect-square shrink-0 overflow-hidden bg-surface2", rounded, className)}>
      {url && !failed ? (
        <img src={url} alt={track?.title || title || ""} loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center" style={{ background: `linear-gradient(135deg, ${pal[0]}, ${pal[1]})` }}>
          {showPattern && <div className="pattern-stars absolute inset-0 opacity-70" />}
          <div className="relative flex flex-col items-center justify-center gap-1 text-center" style={{ color: pal[2] }}>
            <svg viewBox="0 0 80 80" width={iconSize * 2.4} height={iconSize * 2.4} fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.95">
              <path d="M40 8l8 23 23 9-23 9-8 23-8-23-23-9 23-9z" />
              <path d="M40 22l5 14 14 4-14 4-5 14-5-14-14-4 14-4z" opacity="0.7" />
              <circle cx="40" cy="40" r="3.2" fill="currentColor" />
            </svg>
            <span className="font-display text-lg font-bold opacity-90">{initial}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Waveform
// ---------------------------------------------------------------------------
export function Waveform({
  trackId,
  url,
  peaks: peaksProp,
  progress = 0,
  height = 56,
  bars = 64,
  onSeek,
  className,
  activeClass = "bg-brand",
  inactiveClass = "bg-line",
}: {
  trackId?: string;
  url?: string | null;
  peaks?: number[] | null;
  progress?: number;
  height?: number;
  bars?: number;
  onSeek?: (ratio: number) => void;
  className?: string;
  activeClass?: string;
  inactiveClass?: string;
}) {
  const [peaks, setPeaks] = useState<number[] | null>(peaksProp || null);
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (peaksProp) {
      setPeaks(peaksProp);
      return;
    }
    const src = url || (trackId ? `/api/media/waveform/${trackId}` : null);
    if (!src) return;
    let alive = true;
    fetch(src, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d && Array.isArray(d.peaks)) setPeaks(d.peaks);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [trackId, url, peaksProp]);

  const sampled = useMemo(() => {
    const raw = peaks && peaks.length ? peaks : Array.from({ length: 48 }, (_, i) => 0.25 + 0.25 * Math.abs(Math.sin(i * 0.7)));
    const out: number[] = [];
    for (let i = 0; i < bars; i++) {
      const a = Math.floor((i / bars) * raw.length);
      const b = Math.max(a + 1, Math.floor(((i + 1) / bars) * raw.length));
      let mx = 0;
      for (let k = a; k < b && k < raw.length; k++) mx = Math.max(mx, raw[k]);
      out.push(mx);
    }
    return out;
  }, [peaks, bars]);

  const handleClick = (clientX: number) => {
    if (!onSeek || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onSeek(ratio);
  };

  const p = Math.min(1, Math.max(0, progress));
  return (
    <div
      ref={ref}
      dir="ltr"
      className={cn("flex w-full select-none items-center gap-[2px]", onSeek && "cursor-pointer", className)}
      style={{ height }}
      onClick={(e) => handleClick(e.clientX)}
      onMouseMove={(e) => {
        if (!onSeek || !ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        setHover(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
      }}
      onMouseLeave={() => setHover(null)}
      role={onSeek ? "slider" : undefined}
      aria-label={onSeek ? "Seek" : undefined}
      aria-valuemin={onSeek ? 0 : undefined}
      aria-valuemax={onSeek ? 100 : undefined}
      aria-valuenow={onSeek ? Math.round(p * 100) : undefined}
    >
      {sampled.map((v, i) => {
        const active = i / sampled.length < p;
        const hovered = hover !== null && i / sampled.length < hover;
        return (
          <span
            key={i}
            className={cn("waveform-bar flex-1 rounded-full", active ? activeClass : inactiveClass, hovered && !active && "opacity-70")}
            style={{ height: `${Math.max(8, Math.min(100, Math.pow(v, 0.8) * 100))}%`, minWidth: 2 }}
          />
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Avatar & section helpers
// ---------------------------------------------------------------------------
export function Avatar({ name, photoUrl, size = 56, className }: { name: string; photoUrl?: string | null; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [photoUrl]);
  return (
    <div className={cn("relative grid shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-brand/25 to-gold/25 font-display font-bold text-brand", className)} style={{ width: size, height: size, fontSize: Math.max(14, size * 0.36) }}>
      {photoUrl && !failed ? <img src={photoUrl} alt={name} loading="lazy" className="absolute inset-0 h-full w-full object-cover" onError={() => setFailed(true)} /> : <span>{initials(name)}</span>}
    </div>
  );
}

export function SectionHeader({ title, subtitle, action, icon }: { title: string; subtitle?: string; action?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <div className="flex items-center gap-2">
          {icon && <span className="text-gold">{icon}</span>}
          <h2 className="section-title">{title}</h2>
        </div>
        {subtitle && <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function StatusBadge({ status, staff }: { status: string; staff?: boolean }) {
  const { l } = useI18n();
  const map: Record<string, { tone: "brand" | "gold" | "danger" | "success" | "muted"; label: [string, string] }> = {
    READY: { tone: "success", label: ["منشور", "Published"] },
    DRAFT: { tone: "gold", label: ["مسودة", "Draft"] },
    PROCESSING: { tone: "brand", label: ["قيد المعالجة", "Processing"] },
    FAILED: { tone: "danger", label: ["فشل", "Failed"] },
    PENDING: { tone: "gold", label: ["قيد انتظار المراجعة", "Pending review"] },
    APPROVED: { tone: "success", label: ["معتمد", "Approved"] },
    REJECTED: { tone: "danger", label: ["مرفوض", "Rejected"] },
    CANCELLED: { tone: "muted", label: ["ملغى", "Cancelled"] },
    NEW: { tone: "gold", label: ["جديد", "New"] },
    IN_REVIEW: { tone: "brand", label: ["قيد الدراسة", "In review"] },
    RESOLVED: { tone: "success", label: ["تم الحل", "Resolved"] },
    CLOSED: { tone: "muted", label: ["مغلق", "Closed"] },
  };
  const item = map[status] || { tone: "muted" as const, label: [status, status] };
  return (
    <Badge tone={item.tone}>
      {staff && status === "DRAFT" ? l("مسودة (للفريق فقط)", "Draft (staff only)") : l(item.label[0], item.label[1])}
    </Badge>
  );
}

export function InfoRow({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-line/60 py-2 last:border-0 sm:flex-row sm:items-start sm:gap-4">
      <div className="w-44 shrink-0 text-xs font-semibold text-muted">{label}</div>
      <div className={cn("min-w-0 flex-1 text-sm leading-6 text-ink/90 break-words", mono && "font-mono text-xs ltr text-start")}>{children}</div>
    </div>
  );
}

export function ImagePlaceholder({ label }: { label?: string }) {
  return (
    <div className="flex aspect-square items-center justify-center rounded-2xl bg-surface2 text-muted">
      <ImageOff size={24} />
      {label && <span className="sr-only">{label}</span>}
    </div>
  );
}
