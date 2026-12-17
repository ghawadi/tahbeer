import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AudioLines,
  BarChart3,
  BookMarked,
  Bug,
  ClipboardCheck,
  Compass,
  FileCheck2,
  FileText,
  FolderKanban,
  Gauge,
  Home,
  Languages,
  LibraryBig,
  ListMusic,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Mic2,
  Monitor,
  Moon,
  PlusSquare,
  ScrollText,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Sun,
  Tags,
  UploadCloud,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useStaffAuth, useTheme, useToast } from "../context/AppContexts";
import { get } from "../lib/api";
import { initials, num } from "../lib/format";
import { Button, Spinner, cn } from "./ui";

type NavItem = { to: string; labelAr: string; labelEn: string; icon: any; badgeKey?: string; end?: boolean; admin?: boolean };

const GROUPS: { titleAr: string; titleEn: string; items: NavItem[] }[] = [
  {
    titleAr: "العمل التحريري", titleEn: "Editorial workflow",
    items: [
      { to: "/staff", labelAr: "لوحة المعلومات", labelEn: "Dashboard", icon: Gauge, end: true },
      { to: "/staff/uploads", labelAr: "مراجعة المرفوعات", labelEn: "Upload review", icon: ClipboardCheck, badgeKey: "pending_uploads" },
      { to: "/staff/tracks", labelAr: "إدارة التسجيلات", labelEn: "Track management", icon: AudioLines },
      { to: "/staff/lyrics", labelAr: "مراجعة الكلمات", labelEn: "Lyrics review", icon: Mic2, badgeKey: "lyrics_drafts" },
      { to: "/staff/add", labelAr: "إضافة مباشرة ودفعية", labelEn: "Direct & batch add", icon: PlusSquare },
      { to: "/staff/corrections", labelAr: "طلبات التصحيح", labelEn: "Corrections", icon: FileCheck2, badgeKey: "pending_corrections" },
    ],
  },
  {
    titleAr: "الإدارة", titleEn: "Administration",
    items: [
      { to: "/staff/feedback", labelAr: "الملاحظات والردود", labelEn: "Feedback", icon: MessageSquare, admin: true, badgeKey: "feedback_new" },
      { to: "/staff/sections", labelAr: "الأقسام المنسّقة", labelEn: "Curated sections", icon: FolderKanban, admin: true },
      { to: "/staff/taxonomy", labelAr: "شجرة التصنيفات", labelEn: "Genre taxonomy", icon: Tags, admin: true },
      { to: "/staff/performers", labelAr: "المؤدون", labelEn: "Performers", icon: Users, admin: true },
      { to: "/staff/places", labelAr: "الأماكن والفئات", labelEn: "Places & categories", icon: MapPin, admin: true },
      { to: "/staff/users", labelAr: "المستخدمون والأدوار", labelEn: "Users & roles", icon: UserCog, admin: true },
      { to: "/staff/analytics", labelAr: "التحليلات والتصدير", labelEn: "Analytics & export", icon: BarChart3, admin: true },
      { to: "/staff/errors", labelAr: "تقارير الأخطاء", labelEn: "Error reports", icon: Bug, admin: true, badgeKey: "errors_open" },
      { to: "/staff/audit", labelAr: "سجل التدقيق", labelEn: "Audit trail", icon: ScrollText, admin: true },
      { to: "/staff/recommendations", labelAr: "التوصيات والرواج", labelEn: "Recommendations", icon: Sparkles, admin: true },
      { to: "/staff/hadith", labelAr: "مراجع الحديث", labelEn: "Hadith corpora", icon: BookMarked, admin: true },
      { to: "/staff/settings", labelAr: "إعدادات النظام", labelEn: "System settings", icon: SettingsIcon, admin: true },
    ],
  },
];

export function StaffLoginPage() {
  const { t, l, locale, to, switchHref } = useI18n();
  const { staff, staffLogin } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (staff) nav(to("/staff"), { replace: true });
  }, [staff, nav, to]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) return setError(l("أدخل البريد وكلمة المرور.", "Enter your email and password."));
    setBusy(true);
    try {
      const u = await staffLogin(email.trim(), password);
      toast(l(`مرحباً ${u.name || u.email} — جلستك جلسة فريق منفصلة.`, `Welcome ${u.name || u.email} — your session is a separate staff session.`), "success");
      nav(to("/staff"), { replace: true });
    } catch (e) {
      setError((e as any)?.message || l("تعذر تسجيل الدخول.", "Sign-in failed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <div className="pattern-stars pointer-events-none fixed inset-0 opacity-25" />
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="panel relative w-full max-w-md overflow-hidden p-6 shadow-lift sm:p-8">
        <div className="pattern-arch pointer-events-none absolute inset-0 opacity-60" />
        <div className="relative">
          <div className="flex items-center justify-between">
            <Link to={to("/")} className="flex items-center gap-2.5">
              <img src="/favicon.svg" alt="" className="h-11 w-11 rounded-2xl" />
              <div>
                <div className="font-display text-xl font-bold leading-none">تهبير</div>
                <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.24em] text-gold">Staff Console</div>
              </div>
            </Link>
            <Link to={switchHref} className="chip"><Languages size={13} /> {locale === "ar" ? "EN" : "ع"}</Link>
          </div>
          <div className="mt-7">
            <div className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-gold to-[#8a611c] text-white"><ShieldCheck size={23} /></div>
            <h1 className="mt-3 font-display text-2xl font-bold">{l("تسجيل دخول فريق المراجعة", "Staff sign-in")}</h1>
            <p className="mt-2 text-sm leading-7 text-muted">{l("لوحة الفريق تستخدم جلسة دخول منفصلة تماماً عن جلسة الموقع العام. تتطلب الحسابات بدور «مراجع» أو «مدير».", "The staff console uses a sign-in session completely separate from the public site. Accounts must hold the Reviewer or Admin role.")}</p>
          </div>
          <form onSubmit={submit} className="mt-6 space-y-4">
            {error && <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger">{error}</p>}
            <label className="block">
              <span className="label">{l("بريد العمل", "Staff email")}</span>
              <input type="email" className="input ltr" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="staff@tahbeer.local" autoComplete="username" required />
            </label>
            <label className="block">
              <span className="label">{l("كلمة المرور", "Password")}</span>
              <input type="password" className="input ltr" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" required />
            </label>
            <Button type="submit" className="h-12 w-full" loading={busy} icon={<ShieldCheck size={17} />}>{l("دخول لوحة الفريق", "Enter staff console")}</Button>
          </form>
          <div className="mt-5 flex items-center justify-between border-t border-line/70 pt-4 text-xs text-muted">
            <Link to={to("/")} className="hover:text-brand">{l("العودة إلى الموقع العام", "Back to public site")}</Link>
            <ThemeCycleButton />
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function ThemeCycleButton() {
  const { pref, cycle } = useTheme();
  const Icon = pref === "light" ? Sun : pref === "dark" ? Moon : Monitor;
  return (
    <button type="button" onClick={cycle} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11px] font-semibold hover:bg-surface2" title={pref}>
      <Icon size={13} /> {pref === "light" ? "Light" : pref === "dark" ? "Dark" : "System"}
    </button>
  );
}

export default function StaffLayout() {
  const { t, l, locale, to, switchHref } = useI18n();
  const { staff, staffLoading, staffLogout } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const isAdmin = staff?.role === "ADMIN";

  const refreshCounts = useCallback(() => {
    if (!staff) return;
    get("/api/staff/dashboard").then((d) => setCounts(d || {})).catch(() => undefined);
  }, [staff]);

  useEffect(() => {
    if (!staffLoading && !staff) nav(to("/staff/login"), { replace: true });
  }, [staff, staffLoading, nav, to]);
  useEffect(() => {
    refreshCounts();
    const timer = window.setInterval(refreshCounts, 30000);
    return () => window.clearInterval(timer);
  }, [refreshCounts, location.pathname]);
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  if (staffLoading) {
    return <div className="grid min-h-screen place-items-center"><Spinner size={30} /></div>;
  }
  if (!staff) return null;

  const rest = location.pathname.replace(/^\/(ar|en)/, "");
  const otherRest = rest.replace(/^\/staff/, "") || "";
  const hrefOther = `/${locale === "ar" ? "en" : "ar"}/staff${otherRest}${location.search}`;
  const currentTitle = (() => {
    for (const g of GROUPS) {
      for (const it of g.items) {
        if (it.end ? rest === it.to : rest === it.to || rest.startsWith(it.to + "/")) return locale === "ar" ? it.labelAr : it.labelEn;
      }
    }
    return locale === "ar" ? "لوحة الفريق" : "Staff console";
  })();

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line/70 px-4 py-4">
        <Link to={to("/staff")} className="flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="h-10 w-10 rounded-2xl" />
          <div>
            <div className="font-display text-lg font-bold leading-none">تهبير</div>
            <div className="mt-1 text-[9px] font-bold uppercase tracking-[0.22em] text-gold">Staff Console</div>
          </div>
        </Link>
        <button type="button" onClick={() => setSidebarOpen(false)} className="btn-icon h-8 w-8 lg:hidden" aria-label={t("close")}><X size={16} /></button>
      </div>
      <div className="px-4 py-3">
        <div className="flex items-center gap-2.5 rounded-2xl border border-line/70 bg-bg/40 p-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand to-brand2 text-xs font-bold text-white dark:text-[#041817]">{initials(staff.name || staff.email)}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold">{staff.name || staff.email}</div>
            <div className="truncate text-[10px] text-muted">{staff.email}</div>
          </div>
          <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", isAdmin ? "bg-gold/15 text-gold" : "bg-brand/15 text-brand")}>{isAdmin ? t("admin") : t("reviewer")}</span>
        </div>
      </div>
      <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {GROUPS.map((group) => {
          const visible = group.items.filter((it) => !it.admin || isAdmin);
          if (!visible.length) return null;
          return (
            <div key={group.titleEn}>
              <div className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-wider text-muted">{l(group.titleAr, group.titleEn)}</div>
              <div className="space-y-0.5">
                {visible.map((it) => {
                  const badge = it.badgeKey ? Number(counts[it.badgeKey] || 0) : 0;
                  const Icon = it.icon;
                  return (
                    <NavLink key={it.to} to={to(it.to)} end={it.end} className={({ isActive }) => cn("flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-semibold transition", isActive ? "bg-brand text-white shadow-soft dark:text-[#041817]" : "text-ink/75 hover:bg-surface2 hover:text-ink")}>
                      {({ isActive }) => (
                        <>
                          <Icon size={16} className={isActive ? "" : "text-muted"} />
                          <span className="min-w-0 flex-1 truncate">{locale === "ar" ? it.labelAr : it.labelEn}</span>
                          {badge > 0 && <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-bold", isActive ? "bg-white/20 text-white dark:text-[#041817]" : it.badgeKey === "errors_open" ? "bg-danger/15 text-danger" : "bg-gold/20 text-gold")}>{num(badge, locale)}</span>}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="space-y-2 border-t border-line/70 p-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <Link to={hrefOther} className="chip"><Languages size={13} /> {locale === "ar" ? "English" : "العربية"}</Link>
          <ThemeCycleButton />
        </div>
        <Link to={to("/")} className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-muted transition hover:bg-surface2 hover:text-ink"><Home size={15} /> {l("الموقع العام", "Public website")}</Link>
        <button
          type="button"
          onClick={async () => {
            await staffLogout();
            toast(l("سُجّل خروجك من لوحة الفريق.", "You signed out of the staff console."), "info");
            nav(to("/staff/login"), { replace: true });
          }}
          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-danger transition hover:bg-danger/10"
        >
          <LogOut size={15} /> {l("خروج الفريق", "Staff sign-out")}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-bg">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 start-0 z-40 hidden w-64 border-e border-line bg-surface/95 shadow-soft backdrop-blur lg:block">{sidebar}</aside>
      {/* Mobile drawer */}
      <AnimatePresence>
        {sidebarOpen && (
          <motion.div className="fixed inset-0 z-[90] lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={() => setSidebarOpen(false)} />
            <motion.aside initial={{ x: locale === "ar" ? "-100%" : "100%" }} animate={{ x: 0 }} exit={{ x: locale === "ar" ? "-100%" : "100%" }} transition={{ type: "spring", stiffness: 320, damping: 34 }} className={cn("relative h-full w-[290px] max-w-[88vw] border-line bg-surface shadow-lift", locale === "ar" ? "me-auto border-e" : "ms-auto border-s")}>
              {sidebar}
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="lg:ps-64">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-line/70 bg-bg/85 px-4 backdrop-blur-xl sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => setSidebarOpen(true)} className="btn-icon h-10 w-10 lg:hidden" aria-label={l("القائمة", "Menu")}><Menu size={19} /></button>
            <div className="min-w-0">
              <div className="truncate font-display text-lg font-bold">{currentTitle}</div>
              <div className="hidden text-[11px] text-muted sm:block">{l("جلسة فريق منفصلة • كل إجراء موقّع في سجل التدقيق", "Separate staff session • every action audited")}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={refreshCounts} className="hidden items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-semibold text-muted transition hover:text-ink sm:inline-flex">
              <Gauge size={13} /> {l(`${num(Number(counts.pending_uploads || 0) + Number(counts.pending_corrections || 0), locale)} بانتظار الإجراء`, `${Number(counts.pending_uploads || 0) + Number(counts.pending_corrections || 0)} awaiting action`)}
            </button>
            <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-brand to-brand2 text-[11px] font-bold text-white lg:hidden dark:text-[#041817]">{initials(staff.name || staff.email)}</span>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1480px] px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function AdminOnly({ children }: { children: React.ReactNode }) {
  const { l, to } = useI18n();
  const { staff } = useStaffAuth();
  if (staff?.role !== "ADMIN") {
    return (
      <div className="panel flex flex-col items-center gap-3 p-10 text-center">
        <ShieldCheck size={30} className="text-gold" />
        <h2 className="font-display text-xl font-bold">{l("هذه الصفحة تتطلب صلاحيات مدير", "This page requires administrator access")}</h2>
        <p className="max-w-md text-sm leading-7 text-muted">{l("حسابك يحمل دور مراجع. يمكنك إدارة المراجعة والتسجيلات والكلمات والتصحيحات، أما إعدادات المنصة والمستخدمون والتصنيفات فهي للمدير فقط.", "Your account has the Reviewer role. You can handle reviews, tracks, lyrics and corrections; platform settings, users and taxonomy are Admin-only.")}</p>
        <Link to={to("/staff")} className="btn-secondary btn-sm">{l("العودة إلى لوحة المعلومات", "Back to dashboard")}</Link>
      </div>
    );
  }
  return <>{children}</>;
}
