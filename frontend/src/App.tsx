import React, { useEffect, useRef } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { AuthProvider, StaffAuthProvider, ThemeProvider, ToastProvider, useAuth, useStaffAuth } from "./context/AppContexts";
import { PlayerProvider } from "./context/PlayerContext";
import { I18nProvider, useI18n } from "./lib/i18n";
import PublicLayout from "./components/PublicLayout";
import StaffLayout, { AdminOnly, StaffLoginPage } from "./components/StaffLayout";
import { Logo } from "./components/Logo";
import HomePage from "./pages/Home";
import BrowsePage from "./pages/Browse";
import TrackPage from "./pages/Track";
import { PerformerPage, PerformersPage } from "./pages/Performers";
import { MapPage, TimelinePage } from "./pages/MapTimeline";
import HadithPage from "./pages/Hadith";
import MushafPage from "./pages/Mushaf";
import LibraryPage from "./pages/Library";
import { MyUploadsPage, UploadPage } from "./pages/UploadPages";
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from "./pages/AuthPages";
import SettingsPage from "./pages/Settings";
import { CorrectionsPage, FeedbackPage, NotFoundPage, NotificationsPage, VerifyPage } from "./pages/Community";
import { StaffDashboard, StaffCorrectionsQueue, StaffLyricsEditor, StaffLyricsQueue, StaffUploadDetail, StaffUploadsQueue } from "./pages/staff/StaffReviewPages";
import { StaffAddPage, StaffTracksPage } from "./pages/staff/StaffTrackPages";
import {
  StaffAnalyticsPage,
  StaffAuditPage,
  StaffErrorsPage,
  StaffFeedbackPage,
  StaffHadithAdminPage,
  StaffPerformersAdminPage,
  StaffPlacesAdminPage as StaffPlacesPage,
  StaffRecommendationsPage,
  StaffSectionsPage,
  StaffSettingsPage,
  StaffTaxonomyPage,
  StaffUsersPage,
} from "./pages/staff/StaffAdminPages";

function LocaleGuard() {
  const { locale } = useParams();
  const location = useLocation();
  if (locale !== "ar" && locale !== "en") {
    const rest = location.pathname.replace(/^\/[^/]+/, "") || "";
    return <Navigate to={`/ar${rest}${location.search}`} replace />;
  }
  return <Outlet />;
}

function RootRedirect() {
  let saved = "ar";
  try {
    const v = localStorage.getItem("tb-locale");
    if (v === "ar" || v === "en") saved = v;
  } catch {
    /* ignore */
  }
  return <Navigate to={`/${saved}`} replace />;
}

// ---------------------------------------------------------------------------
// First-party page-view analytics + global error reporting (best-effort)
// ---------------------------------------------------------------------------
function GlobalTelemetry() {
  const location = useLocation();
  const lastPath = useRef<string>("");
  useEffect(() => {
    if (lastPath.current === location.pathname) return;
    lastPath.current = location.pathname;
    const isStaff = /^\/(ar|en)\/staff/.test(location.pathname);
    const payload = {
      events: [
        {
          name: "page_view",
          path: location.pathname,
          surface: isStaff ? "staff" : "public",
        },
      ],
    };
    try {
      fetch("/api/analytics/events", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
    } catch {
      /* ignore */
    }
  }, [location.pathname]);

  useEffect(() => {
    let lastSent = 0;
    const send = (message: string, stack?: string) => {
      const now = Date.now();
      if (now - lastSent < 4000) return;
      lastSent = now;
      try {
        const isStaff = /^\/(ar|en)\/staff/.test(location.pathname);
        fetch("/api/errors/report", {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            surface: isStaff ? "staff" : "public",
            error_type: "FrontendError",
            message: String(message || "Script error").slice(0, 500),
            route: location.pathname,
            stack: stack ? String(stack).slice(0, 3500) : undefined,
          }),
        }).catch(() => undefined);
      } catch {
        /* ignore */
      }
    };
    const onError = (ev: ErrorEvent) => send(ev.message || "Script error", ev.error?.stack);
    const onRejection = (ev: PromiseRejectionEvent) => {
      const reason: any = ev.reason;
      // Ignore aborted fetches and auth failures, which are expected flows.
      if (reason?.name === "AbortError") return;
      if (typeof reason?.status === "number" && reason.status < 500) return;
      send(reason?.message || String(reason || "Unhandled rejection"), reason?.stack);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [location.pathname]);
  return null;
}

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    const isStaff = /^\/(ar|en)\/staff/.test(window.location.pathname);
    fetch("/api/errors/report", {
      method: "POST",
      credentials: "include",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ surface: isStaff ? "staff" : "public", error_type: error.name || "ReactError", message: error.message || "Render error", route: window.location.pathname, stack: `${error.stack || ""}\n${info.componentStack || ""}`.slice(0, 3500) }),
    }).catch(() => undefined);
  }
  render() {
    if (!this.state.hasError) return this.props.children;
    const isAr = document.documentElement.lang !== "en";
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-10 text-ink">
        <div className="panel max-w-md p-8 text-center">
          <Logo className="mx-auto h-12 w-auto" />
          <h1 className="mt-4 font-display text-2xl font-bold">{isAr ? "حدث خطأ غير متوقع في الواجهة" : "An unexpected interface error occurred"}</h1>
          <p className="mt-2 text-sm leading-7 text-muted">{isAr ? "سجّلنا التقرير التقني تلقائياً دون أي بيانات شخصية. يمكنك إعادة تحميل الصفحة أو العودة إلى الرئيسية." : "A technical report was recorded automatically without personal data. Reload the page or return home."}</p>
          <div className="mt-5 flex justify-center gap-2">
            <button className="btn-primary" onClick={() => window.location.reload()}>{isAr ? "إعادة تحميل الصفحة" : "Reload page"}</button>
            <a className="btn-secondary" href={isAr ? "/ar" : "/en"}>{isAr ? "الرئيسية" : "Home"}</a>
          </div>
        </div>
      </div>
    );
  }
}

function ScrollToTop() {
  const location = useLocation();
  useEffect(() => {
    if (location.hash) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "instant" as ScrollBehavior });
  }, [location.pathname]);
  return null;
}

function PublicShell() {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={location.pathname} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18, ease: "easeOut" }}>
        <Outlet />
      </motion.div>
    </AnimatePresence>
  );
}

// Wrapper that makes nested staff routes render inside StaffLayout's <Outlet/>.
function StaffInner() {
  return <Outlet />;
}

function AppRoutes() {
  return (
    <>
      <ScrollToTop />
      <GlobalTelemetry />
      <Routes>
        <Route path="/" element={<RootRedirect />} />

        {/* Staff sign-in sits outside the protected staff layout. */}
        <Route path="/:locale/staff/login" element={<StaffLoginPage />} />

        {/* Staff console (separate session/layout). */}
        <Route path="/:locale/staff" element={<LocaleGuard />}>
          <Route element={<StaffLayout />}>
            <Route index element={<StaffDashboard />} />
            <Route path="uploads" element={<StaffUploadsQueue />} />
            <Route path="uploads/:uploadId" element={<StaffUploadDetail />} />
            <Route path="tracks" element={<StaffTracksPage />} />
            <Route path="lyrics" element={<StaffLyricsQueue />} />
            <Route path="lyrics/:trackId" element={<StaffLyricsEditor />} />
            <Route path="add" element={<StaffAddPage />} />
            <Route path="corrections" element={<StaffCorrectionsQueue />} />
            <Route path="feedback" element={<AdminOnly><StaffFeedbackPage /></AdminOnly>} />
            <Route path="sections" element={<AdminOnly><StaffSectionsPage /></AdminOnly>} />
            <Route path="taxonomy" element={<AdminOnly><StaffTaxonomyPage /></AdminOnly>} />
            <Route path="performers" element={<AdminOnly><StaffPerformersAdminPage /></AdminOnly>} />
            <Route path="places" element={<AdminOnly><StaffPlacesPage /></AdminOnly>} />
            <Route path="users" element={<AdminOnly><StaffUsersPage /></AdminOnly>} />
            <Route path="analytics" element={<AdminOnly><StaffAnalyticsPage /></AdminOnly>} />
            <Route path="errors" element={<AdminOnly><StaffErrorsPage /></AdminOnly>} />
            <Route path="audit" element={<AdminOnly><StaffAuditPage /></AdminOnly>} />
            <Route path="recommendations" element={<AdminOnly><StaffRecommendationsPage /></AdminOnly>} />
            <Route path="hadith" element={<AdminOnly><StaffHadithAdminPage /></AdminOnly>} />
            <Route path="settings" element={<AdminOnly><StaffSettingsPage /></AdminOnly>} />
            <Route path="*" element={<AdminOnly><StaffDashboard /></AdminOnly>} />
          </Route>
        </Route>

        {/* Public website with locale prefix. */}
        <Route path="/:locale" element={<LocaleGuard />}>
          <Route element={<PublicLayout />}>
            <Route index element={<HomePage />} />
            <Route path="browse" element={<BrowsePage />} />
            <Route path="map" element={<MapPage />} />
            <Route path="timeline" element={<TimelinePage />} />
            <Route path="mushaf" element={<MushafPage />} />
            <Route path="hadith" element={<HadithPage />} />
            <Route path="performers" element={<PerformersPage />} />
            <Route path="performers/:id" element={<PerformerPage />} />
            <Route path="tracks/:idOrSlug" element={<TrackPage />} />
            <Route path="library" element={<LibraryPage />} />
            <Route path="upload" element={<UploadPage />} />
            <Route path="my-uploads" element={<MyUploadsPage />} />
            <Route path="verify" element={<VerifyPage />} />
            <Route path="feedback" element={<FeedbackPage />} />
            <Route path="corrections" element={<CorrectionsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="register" element={<RegisterPage />} />
            <Route path="forgot-password" element={<ForgotPasswordPage />} />
            <Route path="reset-password" element={<ResetPasswordPage />} />
            <Route path="verify-email" element={<VerifyEmailPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <StaffAuthProvider>
              <PlayerProvider>
                <ErrorBoundary>
                  <AppRoutes />
                </ErrorBoundary>
              </PlayerProvider>
            </StaffAuthProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </I18nProvider>
  );
}
