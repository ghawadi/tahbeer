import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bell,
  Compass,
  Heart,
  Languages,
  ListMusic,
  LogIn,
  LogOut,
  Menu,
  Mic2,
  Monitor,
  Moon,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Sun,
  UploadCloud,
  UserRound,
  X,
  Clock3,
  MapPin,
  BookOpen,
  Library,
  MessageSquarePlus,
  BadgeCheck,
  FileCheck2,
  Volume2,
} from "lucide-react";
import { useI18n, localizedName } from "../lib/i18n";
import { useAuth, useStaffAuth, useTheme, useToast } from "../context/AppContexts";
import { usePlayer } from "../context/PlayerContext";
import { get, type Track } from "../lib/api";
import { hijriToday, initials, num } from "../lib/format";
import { Avatar, Badge, Button, Cover, Drawer, Modal, Spinner, cn } from "./ui";
import { PlayerBar, ExpandedPlayer } from "./Player";
import { Logo } from "./Logo";

function Brand({ compact }: { compact?: boolean }) {
  const { to } = useI18n();
  return (
    <Link to={to("/")} className="group flex items-center gap-2.5" aria-label="Tahbeer">
      <Logo className={compact ? "h-9 w-auto transition group-hover:scale-[1.03]" : "h-10 w-auto transition group-hover:scale-[1.03]"} />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[20px] font-bold tracking-tight text-ink">تحبير</span>
        <span className="mt-1 text-[9px] font-bold uppercase tracking-[0.28em] text-gold">TAHBEER</span>
      </span>
    </Link>
  );
}

const NAV = [
  { path: "/", key: "home", icon: Sparkles },
  { path: "/browse", key: "browse", icon: Compass },
  { path: "/mushaf", key: "mushaf", icon: BookOpen },
  { path: "/hadith", key: "hadith", icon: Mic2 },
  { path: "/performers", key: "performers", icon: UserRound },
  { path: "/map", key: "map", icon: MapPin },
  { path: "/timeline", key: "timeline", icon: Clock3 },
];

function ThemeButton() {
  const { pref, resolved, cycle } = useTheme();
  const { t, l } = useI18n();
  const label = pref === "light" ? t("light") : pref === "dark" ? t("dark") : l("حسب النظام", "System");
  const Icon = pref === "light" ? Sun : pref === "dark" ? Moon : Monitor;
  return (
    <button type="button" onClick={cycle} className="btn-icon h-10 w-10" title={`${t("theme")}: ${label}`} aria-label={`${t("theme")}: ${label}`} data-theme-state={resolved}>
      <Icon size={18} />
    </button>
  );
}

function SearchOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, l, locale, to } = useI18n();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [touched, setTouched] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setTracks([]);
      setPeople([]);
      setTouched(false);
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  useEffect(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    const query = q.trim();
    if (query.length < 2) {
      setTracks([]);
      setPeople([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setTouched(true);
    timerRef.current = window.setTimeout(async () => {
      try {
        const [tr, pe] = await Promise.all([
          get(`/api/tracks?q=${encodeURIComponent(query)}&per_page=5`),
          get(`/api/performers?q=${encodeURIComponent(query)}`).catch(() => ({ items: [] })),
        ]);
        setTracks(tr.items || []);
        setPeople((pe.items || []).slice(0, 4));
      } catch {
        setTracks([]);
        setPeople([]);
      } finally {
        setLoading(false);
      }
    }, 240);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [q, open]);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const query = q.trim();
    onClose();
    nav(`${to("/browse")}${query ? `?q=${encodeURIComponent(query)}` : ""}`);
  };

  return (
    <Modal open={open} onClose={onClose} title={t("search")} size="lg">
      <form onSubmit={submit} className="space-y-4">
        <div className="relative">
          <Search size={18} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} className="input h-13 rounded-2xl ps-11 pe-4 py-3.5 text-base" placeholder={t("search_placeholder")} aria-label={t("search")} />
          {loading && <Spinner size={17} className="absolute end-4 top-1/2 -translate-y-1/2" />}
        </div>
        {q.trim().length < 2 ? (
          <div className="space-y-3">
            <p className="text-sm text-muted">{t("search_hint")}</p>
            <div className="flex flex-wrap gap-2">
              {[
                [l("الفاتحة", "Al-Fatihah"), "/browse?q=الفاتحة"],
                [l("تراويح", "Taraweeh"), "/browse?genre=taraweeh"],
                [l("أناشيد", "Nasheeds"), "/browse?genre=nasheeds"],
                [l("مقام بيات", "Maqam Bayati"), "/browse?maqam=بيات"],
                [l("أذان", "Adhan"), "/browse?genre=adhan"],
              ].map(([label, path]) => (
                <Link key={path} to={to(path!)} onClick={onClose} className="chip transition hover:border-gold/60 hover:text-gold">
                  {label}
                </Link>
              ))}
            </div>
          </div>
        ) : !loading && touched && !tracks.length && !people.length ? (
          <div className="rounded-2xl bg-surface2 p-6 text-center text-sm text-muted">{t("no_results")}</div>
        ) : (
          <div className="space-y-5">
            {tracks.length > 0 && (
              <div>
                <div className="mb-2 text-xs font-bold text-muted">{l("تسجيلات", "Recordings")}</div>
                <div className="space-y-1.5">
                  {tracks.map((tr) => (
                    <Link key={tr.id} to={to(`/tracks/${tr.slug || tr.id}`)} onClick={onClose} className="flex items-center gap-3 rounded-2xl border border-transparent p-2 transition hover:border-line hover:bg-surface2">
                      <Cover track={tr} className="h-12 w-12" rounded="rounded-xl" iconSize={12} />
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-1 text-sm font-bold">{tr.title}</div>
                        <div className="line-clamp-1 text-xs text-muted">
                          {(tr.performers || []).map((p) => (locale === "ar" ? p.name_ar : p.name_en || p.name_ar)).join("، ")}
                          {tr.genre ? ` • ${locale === "ar" ? tr.genre.name_ar : tr.genre.name_en || tr.genre.name_ar}` : ""}
                        </div>
                      </div>
                      {tr.maqamat?.[0] && <span className="hidden rounded-full bg-gold/10 px-2 py-0.5 text-[11px] text-gold sm:inline">{tr.maqamat[0]}</span>}
                    </Link>
                  ))}
                </div>
              </div>
            )}
            {people.length > 0 && (
              <div>
                <div className="mb-2 text-xs font-bold text-muted">{t("performers")}</div>
                <div className="flex flex-wrap gap-2">
                  {people.map((p) => (
                    <Link key={p.id} to={to(`/performers/${p.id}`)} onClick={onClose} className="chip gap-2 py-1.5 transition hover:border-gold/60">
                      <Avatar name={p.name_ar} photoUrl={p.photo_url} size={26} className="rounded-lg" />
                      <span>{locale === "ar" ? p.name_ar : p.name_en || p.name_ar}</span>
                      <span className="text-muted">{p.role_label_en && locale === "en" ? p.role_label_en : p.role_label_ar}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
            <Button type="submit" className="w-full" icon={<Search size={16} />}>
              {l(`عرض كل نتائج «${q.trim()}»`, `View all results for “${q.trim()}”`)}
            </Button>
          </div>
        )}
      </form>
    </Modal>
  );
}

export function Header() {
  const { t, l, locale, to, switchHref, otherLocale } = useI18n();
  const { user, logout } = useAuth();
  const { staff } = useStaffAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const refreshUnread = useCallback(() => {
    if (!user) {
      setUnread(0);
      return;
    }
    get<{ unread: number }>("/api/notifications/unread-count")
      .then((d) => setUnread(d.unread || 0))
      .catch(() => undefined);
  }, [user]);

  useEffect(() => {
    refreshUnread();
    const timer = window.setInterval(refreshUnread, 30000);
    const onEvent = () => refreshUnread();
    const onVis = () => document.visibilityState === "visible" && refreshUnread();
    window.addEventListener("tb-notifications-changed", onEvent);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("tb-notifications-changed", onEvent);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refreshUnread]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
    setProfileOpen(false);
    setSearchOpen(false);
  }, [location.pathname]);

  // Localized default title/description for public pages (track pages set their own title).
  useEffect(() => {
    if (location.pathname.includes("/tracks/")) return;
    document.title =
      locale === "ar"
        ? "تحبير · Tahbeer — مكتبة الصوت الإسلامي المنسّق"
        : "Tahbeer · تحبير — Curated Islamic Vocal Library";
    const meta = document.querySelector('meta[name="description"]');
    if (meta) {
      meta.setAttribute(
        "content",
        locale === "ar"
          ? "تحبير — مكتبة صوتية إسلامية منسّقة يراجعها فريق التحرير: تلاوات، أناشيد، حداء، أذان، أدعية وأحاديث. كل تسجيل موثّق بإسناد رقمي."
          : "Tahbeer is an Arabic-first, bilingual library of curated Islamic vocal audio: Quran recitations, nasheeds, huda, adhan, duaa and hadith recordings — editorially reviewed with signed provenance."
      );
    }
  }, [locale, location.pathname]);

  const handleLogout = async () => {
    await logout();
    setProfileOpen(false);
    toast(l("تم تسجيل الخروج.", "You have been signed out."), "info");
    nav(to("/"));
  };

  const staffLink = staff || user?.is_staff;

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-line/70 bg-bg/80 backdrop-blur-xl">
        <div className="container-page flex h-[68px] items-center justify-between gap-3">
          <div className="flex items-center gap-4 xl:gap-7">
            <Brand />
            <nav className="hidden items-center gap-0.5 lg:flex" aria-label={l("التنقل الرئيسي", "Primary navigation")}>
              {NAV.map((item) => (
                <NavLink
                  key={item.path}
                  to={to(item.path)}
                  end={item.path === "/"}
                  className={({ isActive }) => cn("rounded-full px-3 py-2 text-[13px] font-semibold transition xl:px-3.5 xl:text-sm", isActive ? "bg-brand/12 text-brand" : "text-ink/75 hover:bg-surface2 hover:text-ink")}
                >
                  {t(item.key)}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button type="button" onClick={() => setSearchOpen(true)} className="btn-icon h-10 w-10" aria-label={t("search")} title={t("search")}>
              <Search size={18} />
            </button>
            <Link to={to("/upload")} className="btn-gold btn-sm hidden h-10 sm:inline-flex" title={t("upload")}>
              <UploadCloud size={16} />
              <span className="hidden md:inline">{t("upload")}</span>
            </Link>
            <ThemeButton />
            <Link to={switchHref} className="hidden h-10 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-bold text-ink transition hover:border-gold/60 hover:bg-surface2 sm:inline-flex" title={t("language")} aria-label={t("language")}>
              <Languages size={15} />
              {otherLocale === "en" ? "EN" : "ع"}
            </Link>
            {user ? (
              <>
                <Link to={to("/notifications")} className="btn-icon relative h-10 w-10" aria-label={t("notifications")} title={t("notifications")}>
                  <Bell size={18} />
                  {unread > 0 && <span className="absolute -end-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">{num(Math.min(unread, 99), locale)}</span>}
                </Link>
                <div className="relative" ref={profileRef}>
                  <button type="button" onClick={() => setProfileOpen((v) => !v)} className="flex h-10 items-center gap-2 rounded-full border border-line bg-surface px-1.5 pe-2.5 transition hover:border-gold/60" aria-label={l("قائمة الحساب", "Account menu")} aria-expanded={profileOpen}>
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br from-brand to-brand2 text-[11px] font-bold text-white dark:text-[#041817]">{initials(user.name || user.email)}</span>
                    <span className="hidden max-w-[90px] truncate text-xs font-bold sm:inline">{user.name || user.email}</span>
                  </button>
                  <AnimatePresence>
                    {profileOpen && (
                      <motion.div initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.97 }} transition={{ duration: 0.16 }} className="panel absolute end-0 top-[calc(100%+10px)] z-[80] w-64 overflow-hidden p-2 shadow-lift">
                        <div className="border-b border-line px-3 py-2.5">
                          <div className="truncate text-sm font-bold">{user.name || user.email}</div>
                          <div className="truncate text-xs text-muted">{user.email}</div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            <Badge tone={user.role === "ADMIN" ? "gold" : user.role === "REVIEWER" ? "brand" : "muted"}>{user.role === "ADMIN" ? t("admin") : user.role === "REVIEWER" ? t("reviewer") : t("listener")}</Badge>
                            {!user.email_verified && <Badge tone="danger">{l("البريد غير مؤكد", "Email unverified")}</Badge>}
                          </div>
                        </div>
                        <div className="py-1.5">
                          {[
                            ["/library", t("library"), Heart],
                            ["/my-uploads", t("my_uploads"), UploadCloud],
                            ["/notifications", t("notifications"), Bell],
                            ["/settings", t("settings"), SettingsIcon],
                            ["/feedback", t("feedback"), MessageSquarePlus],
                          ].map(([path, label, Icon]: any) => (
                            <Link key={path} to={to(path)} className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-ink/85 transition hover:bg-surface2" onClick={() => setProfileOpen(false)}>
                              <Icon size={16} className="text-muted" /> {label}
                            </Link>
                          ))}
                          {staffLink && (
                            <Link to={`/${locale}/staff`} className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold text-brand transition hover:bg-brand/10">
                              <ShieldCheck size={16} /> {t("staff_console")}
                            </Link>
                          )}
                        </div>
                        <div className="border-t border-line pt-1.5">
                          <button type="button" onClick={handleLogout} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-danger transition hover:bg-danger/10">
                            <LogOut size={16} /> {t("logout")}
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </>
            ) : (
              <div className="hidden items-center gap-1.5 sm:flex">
                <Link to={`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`} className="btn-ghost btn-sm h-10 px-3.5">
                  {t("login")}
                </Link>
                <Link to={to("/register")} className="btn-primary btn-sm h-10 px-4">
                  {t("register")}
                </Link>
              </div>
            )}
            <button type="button" onClick={() => setMobileOpen(true)} className="btn-icon h-10 w-10 lg:hidden" aria-label={l("القائمة", "Menu")}>
              <Menu size={19} />
            </button>
          </div>
        </div>
      </header>

      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />

      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title={<Brand compact />} widthClass="max-w-xs">
        <div className="space-y-5">
          <nav className="space-y-1">
            {NAV.map((item) => (
              <NavLink key={item.path} to={to(item.path)} end={item.path === "/"} onClick={() => setMobileOpen(false)} className={({ isActive }) => cn("flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-semibold transition", isActive ? "bg-brand/12 text-brand" : "hover:bg-surface2")}>
                <item.icon size={18} className="text-gold" /> {t(item.key)}
              </NavLink>
            ))}
          </nav>
          <div className="divider-gold" />
          <nav className="space-y-1">
            {[
              ["/upload", t("upload"), UploadCloud],
              ["/verify", t("verify"), BadgeCheck],
              ["/feedback", t("feedback"), MessageSquarePlus],
              ["/corrections", t("corrections"), FileCheck2],
              ["/library", t("library"), Library],
              ["/my-uploads", t("my_uploads"), ListMusic],
            ].map(([path, label, Icon]: any) => (
              <Link key={path} to={to(path)} onClick={() => setMobileOpen(false)} className="flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition hover:bg-surface2">
                <Icon size={17} className="text-muted" /> {label}
              </Link>
            ))}
          </nav>
          <div className="divider-gold" />
          <div className="flex items-center justify-between gap-2 px-1">
            <Link to={switchHref} className="chip" onClick={() => setMobileOpen(false)}>
              <Languages size={14} /> {otherLocale === "en" ? "English" : "العربية"}
            </Link>
            <ThemeButton />
          </div>
          {!user ? (
            <div className="grid grid-cols-2 gap-2">
              <Link to={to("/login")} onClick={() => setMobileOpen(false)} className="btn-secondary btn-sm">
                {t("login")}
              </Link>
              <Link to={to("/register")} onClick={() => setMobileOpen(false)} className="btn-primary btn-sm">
                {t("register")}
              </Link>
            </div>
          ) : (
            <div className="space-y-2">
              <Link to={to("/settings")} onClick={() => setMobileOpen(false)} className="btn-secondary btn-sm w-full">
                <SettingsIcon size={15} /> {t("settings")}
              </Link>
              <button
                type="button"
                onClick={async () => {
                  setMobileOpen(false);
                  await logout();
                  nav(to("/"));
                }}
                className="btn-ghost btn-sm w-full text-danger"
              >
                <LogOut size={15} /> {t("logout")}
              </button>
            </div>
          )}
        </div>
      </Drawer>
    </>
  );
}

export function Footer() {
  const { t, l, locale, to } = useI18n();
  return (
    <footer className="relative mt-16 border-t border-line/70 bg-surface/50">
      <div className="pattern-stars pointer-events-none absolute inset-0 opacity-30" />
      <div className="container-page relative grid gap-9 py-12 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <Brand />
          <p className="mt-4 max-w-sm text-sm leading-7 text-muted">
            {l("مكتبة صوتية إسلامية منسّقة: ينتقيها ويحرّرها قُرّاء متخصصون، ويُوصف كل تسجيل ببيانات مضمّنة دقيقة وكلمات متزامنة، ويُوقَّع ليحمل إثبات أصالته معه.", "A curated Islamic vocal library: every recording is selected and reviewed by specialist readers, described with precise embedded metadata and synced lyrics, and signed so its provenance travels with the file.")}
          </p>
          <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-gold/30 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold">
            <BadgeCheck size={15} /> {l("مراجعة القُرّاء • توقيع Ed25519", "Editorially reviewed • Ed25519 signed")}
          </div>
        </div>
        <div>
          <div className="mb-3 font-display text-sm font-bold text-ink">{l("استكشف", "Discover")}</div>
          <ul className="space-y-2 text-sm text-muted">
            {[
              ["/browse", t("browse")],
              ["/mushaf", t("mushaf")],
              ["/hadith", t("hadith")],
              ["/performers", t("performers")],
              ["/map", t("map")],
              ["/timeline", t("timeline")],
            ].map(([p, lab]) => (
              <li key={p}>
                <Link to={to(p)} className="transition hover:text-gold">{lab}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-3 font-display text-sm font-bold text-ink">{l("المجتمع", "Community")}</div>
          <ul className="space-y-2 text-sm text-muted">
            {[
              ["/verify", t("verify")],
              ["/upload", t("upload")],
              ["/feedback", t("feedback")],
              ["/corrections", t("corrections")],
              ["/library", t("library")],
              ["/settings", t("settings")],
            ].map(([p, lab]) => (
              <li key={p}>
                <Link to={to(p)} className="transition hover:text-gold">{lab}</Link>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-3 font-display text-sm font-bold text-ink">{l("عن المنصة", "Platform")}</div>
          <ul className="space-y-2 text-sm text-muted">
            <li>{l("التاريخ الهجري اليوم", "Today in Hijri")}: <span className="font-semibold text-ink/85">{hijriToday(locale)}</span></li>
            <li>
              <Link to={`/${locale}/staff`} className="inline-flex items-center gap-1.5 transition hover:text-gold">
                <ShieldCheck size={14} /> {t("staff_console")}
              </Link>
            </li>
            <li>{l("خصوصية التقييمات والملاحظات", "Private ratings & notes")}</li>
            <li>{l("سجل إثبات غير قابل للتعديل", "Immutable provenance registry")}</li>
          </ul>
        </div>
      </div>
      <div className="relative border-t border-line/60">
        <div className="container-page flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4 text-xs text-muted">
          <span>© {new Date().getFullYear()} {l("تحبير — Tahbeer", "Tahbeer — تحبير")}</span>
          <span>
            {l("صُنع موقع تحبير بواسطة ", "This Tahbeer website was made by ")}
            <a href="https://ghawadi.com/" target="_blank" rel="noopener noreferrer" className="font-semibold text-ink/80 underline decoration-gold/50 underline-offset-4 transition hover:text-gold">
              Ghawadi
            </a>
            <span className="mx-1.5 opacity-50">·</span>
            <a href="https://ghawadi.com/ar/" lang="ar" target="_blank" rel="noopener noreferrer" className="font-semibold text-ink/80 underline decoration-gold/50 underline-offset-4 transition hover:text-gold">
              غوادي
            </a>
          </span>
          <span className="inline-flex items-center gap-1.5"><Volume2 size={13} className="text-gold" /> {l("الصوت يرافقك حيث ذهبت", "Sound that travels with you")}</span>
        </div>
      </div>
    </footer>
  );
}

export default function PublicLayout() {
  const { current } = usePlayer();
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className={cn("flex-1", current && "pb-24 sm:pb-28")}>
        <Outlet />
      </main>
      <div className={cn(current && "pb-24 sm:pb-28")}>
        <Footer />
      </div>
      <PlayerBar />
      <ExpandedPlayer />
    </div>
  );
}
