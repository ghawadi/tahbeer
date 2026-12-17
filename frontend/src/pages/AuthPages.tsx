import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, LockKeyhole, Mail, MailCheck, ShieldCheck, Sparkles, UserPlus } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useToast } from "../context/AppContexts";
import { errText, get, post } from "../lib/api";
import { Button, Field, PageLoader, cn } from "../components/ui";

function AuthShell({ title, subtitle, icon, children, footer }: { title: string; subtitle?: string; icon?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  const { l, to } = useI18n();
  return (
    <div className="container-page flex min-h-[calc(100vh-220px)] items-center justify-center py-10">
      <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }} className="relative w-full max-w-md">
        <div className="absolute -inset-4 rounded-[2.5rem] bg-gradient-to-br from-gold/15 via-brand/10 to-transparent blur-2xl" />
        <div className="panel relative overflow-hidden p-6 sm:p-8">
          <div className="pattern-stars pointer-events-none absolute inset-0 opacity-25" />
          <div className="relative">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-brand to-brand2 text-white shadow-soft dark:text-[#041817]">{icon || <Sparkles size={24} />}</div>
            <h1 className="mt-4 text-center font-display text-2xl font-bold sm:text-3xl">{title}</h1>
            {subtitle && <p className="mt-2 text-center text-sm leading-7 text-muted">{subtitle}</p>}
            <div className="mt-6">{children}</div>
            {footer && <div className="mt-5 border-t border-line/70 pt-4 text-center text-sm text-muted">{footer}</div>}
          </div>
        </div>
        <p className="mt-4 text-center text-xs text-muted">
          <Link to={to("/")} className="inline-flex items-center gap-1 hover:text-brand"><ArrowLeft size={13} /> {l("العودة إلى الصفحة الرئيسية", "Back to home")}</Link>
        </p>
      </motion.div>
    </div>
  );
}

function PasswordInput({ value, onChange, placeholder, autoComplete, id }: { value: string; onChange: (v: string) => void; placeholder?: string; autoComplete?: string; id?: string }) {
  const [show, setShow] = useState(false);
  const { l } = useI18n();
  return (
    <div className="relative">
      <input id={id} type={show ? "text" : "password"} className="input pe-11" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete={autoComplete} dir="ltr" />
      <button type="button" onClick={() => setShow((v) => !v)} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted hover:bg-surface2 hover:text-ink" aria-label={show ? l("إخفاء كلمة المرور", "Hide password") : l("إظهار كلمة المرور", "Show password")}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function GoogleButton({ locale }: { locale: string }) {
  const { l } = useI18n();
  return (
    <a href={`/api/auth/google/start?locale=${locale}`} className="btn-secondary w-full">
      <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.09 3.57-5.16 3.57-8.81z" />
        <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.09A12 12 0 0 0 12 24z" />
        <path fill="#FBBC05" d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.8.14-1.57.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l4-3.09z" />
        <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l4 3.09C6.23 6.88 8.88 4.77 12 4.77z" />
      </svg>
      {l("المتابعة باستخدام Google", "Continue with Google")}
    </a>
  );
}

export function LoginPage() {
  const { t, l, locale, to } = useI18n();
  const { user, login } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [sp] = useSearchParams();
  const next = sp.get("next") || "";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<any | null>(null);
  const oauthError = sp.get("error");

  useEffect(() => {
    get("/api/config").then(setConfig).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (user) nav(next && next.startsWith("/") ? next : to("/"), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);
  useEffect(() => {
    if (oauthError) setError(l("تعذر إكمال تسجيل الدخول عبر Google. حاول مجدداً.", "Google sign-in could not be completed. Please try again."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oauthError]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError(l("أدخل البريد الإلكتروني وكلمة المرور.", "Enter your email and password."));
      return;
    }
    setBusy(true);
    try {
      await login(email.trim(), password);
      toast(l("مرحباً بعودتك!", "Welcome back!"), "success");
      nav(next && next.startsWith("/") ? next : to("/"), { replace: true });
    } catch (err) {
      setError(errText(err, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title={t("login")} subtitle={l("أهلاً بعودتك إلى تهبير. سجّل الدخول لمزامنة مفضلتك وقوائمك وتقييماتك الخاصة.", "Welcome back to Tahbeer. Sign in to sync your favorites, playlists and private ratings.")} icon={<LockKeyhole size={25} />} footer={<>{l("ليس لديك حساب؟", "New to Tahbeer?")} <Link to={`${to("/register")}${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-bold text-brand hover:underline">{t("register")}</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertCircle size={15} className="mt-1 shrink-0" /> {error}</p>}
        <Field label={l("البريد الإلكتروني", "Email")} required>
          <div className="relative">
            <Mail size={16} className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input type="email" className="input ps-10 ltr" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="email" required />
          </div>
        </Field>
        <Field label={l("كلمة المرور", "Password")} required>
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" placeholder="••••••••" />
        </Field>
        <div className="flex justify-end">
          <Link to={to("/forgot-password")} className="text-xs font-semibold text-brand hover:underline">{l("نسيت كلمة المرور؟", "Forgot password?")}</Link>
        </div>
        <Button type="submit" className="h-12 w-full" loading={busy}>{t("login")}</Button>
        {config?.google_enabled && (
          <>
            <div className="flex items-center gap-3 text-[11px] text-muted"><span className="h-px flex-1 bg-line" /> {l("أو", "or")} <span className="h-px flex-1 bg-line" /></div>
            <GoogleButton locale={locale} />
          </>
        )}
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { t, l, locale, to } = useI18n();
  const { user, register } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [sp] = useSearchParams();
  const next = sp.get("next") || "";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<any | null>(null);
  const [done, setDone] = useState<{ verification?: any } | null>(null);

  useEffect(() => {
    get("/api/config").then(setConfig).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (user && !done) nav(next && next.startsWith("/") ? next : to("/"), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !email.includes("@")) return setError(l("أدخل بريداً إلكترونياً صالحاً.", "Enter a valid email address."));
    if (password.length < 8) return setError(l("كلمة المرور يجب أن تكون ٨ أحرف على الأقل.", "Password must be at least 8 characters."));
    if (password !== confirm) return setError(l("كلمتا المرور غير متطابقتين.", "Passwords do not match."));
    setBusy(true);
    try {
      const d = await register({ email: email.trim().toLowerCase(), password, name: name.trim(), locale });
      setDone({ verification: d.verification });
      toast(l("أُنشئ حسابك بنجاح.", "Your account was created."), "success");
    } catch (err) {
      setError(errText(err, locale));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const devLink = done.verification?.dev_link;
    return (
      <AuthShell title={l("تم إنشاء الحساب", "Account created")} subtitle={l("أرسلنا رابط تأكيد إلى بريدك الإلكتروني. تأكيد البريد يحمي حسابك ويفعّل استعادة كلمة المرور.", "We sent a verification link to your email. Verifying your email protects your account and enables password recovery.")} icon={<MailCheck size={25} />}>
        <div className="space-y-4 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 size={24} /></div>
          {devLink && (
            <div className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3.5 text-start text-xs leading-6">
              <div className="font-bold text-gold">{l("رابط التأكيد (وضع التطوير)", "Verification link (development mode)")}</div>
              <a href={devLink} className="link mt-1 block break-all font-mono text-[11px] ltr">{devLink}</a>
            </div>
          )}
          <Button className="w-full" onClick={() => nav(next && next.startsWith("/") ? next : to("/"))}>{l("المتابعة إلى تهبير", "Continue to Tahbeer")}</Button>
          <Link to={to("/settings")} className="link text-xs">{l("إدارة تفضيلات الحساب", "Manage account preferences")}</Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t("register")} subtitle={l("أنشئ حساباً مجانياً لحفظ مفضلتك وقوائم تشغيلك وتقييماتك الخاصة ورفع التسجيلات.", "Create a free account to keep favorites, playlists and private ratings, and to submit recordings.")} icon={<UserPlus size={25} />} footer={<>{l("لديك حساب بالفعل؟", "Already have an account?")} <Link to={`${to("/login")}${next ? `?next=${encodeURIComponent(next)}` : ""}`} className="font-bold text-brand hover:underline">{t("login")}</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        {error && <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertCircle size={15} className="mt-1 shrink-0" /> {error}</p>}
        <Field label={l("الاسم", "Name")} hint={l("يظهر في إشعاراتك ومساهماتك فقط.", "Shown only in your notifications and contributions.")}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={l("اسمك الكريم", "Your name")} autoComplete="name" />
        </Field>
        <Field label={l("البريد الإلكتروني", "Email")} required>
          <input type="email" className="input ltr" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="email" required />
        </Field>
        <Field label={l("كلمة المرور", "Password")} required hint={l("٨ أحرف على الأقل. تُخزَّن بتشفير أحادي الاتجاه قوي (Argon2id).", "At least 8 characters. Stored with a strong one-way memory-hard hash (Argon2id).")}>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" placeholder="••••••••" />
        </Field>
        <Field label={l("تأكيد كلمة المرور", "Confirm password")} required>
          <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" placeholder="••••••••" />
        </Field>
        <Button type="submit" className="h-12 w-full" loading={busy}>{t("register")}</Button>
        {config?.google_enabled && (
          <>
            <div className="flex items-center gap-3 text-[11px] text-muted"><span className="h-px flex-1 bg-line" /> {l("أو", "or")} <span className="h-px flex-1 bg-line" /></div>
            <GoogleButton locale={locale} />
          </>
        )}
        <p className="text-center text-[11px] leading-5 text-muted">{l("بإنشائك حساباً فإنك توافق على استخدام المنصة باحترام للمحتوى والمراجعين.", "By creating an account you agree to use the platform respectfully toward content and reviewers.")}</p>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { t, l, locale, to } = useI18n();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const d = await post("/api/auth/forgot-password", { email: email.trim() });
      setSent(d);
    } catch (err) {
      setError(errText(err, locale));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title={l("استعادة كلمة المرور", "Reset your password")} subtitle={l("أدخل بريدك الإلكتروني وسنرسل رابطاً لإعادة تعيين كلمة المرور صالحاً لمدة ٣٠ دقيقة.", "Enter your email and we will send a password reset link valid for 30 minutes.")} icon={<KeyRound size={25} />} footer={<Link to={to("/login")} className="font-bold text-brand hover:underline">{l("العودة لتسجيل الدخول", "Back to sign in")}</Link>}>
      {sent ? (
        <div className="space-y-4 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-success/15 text-success"><MailCheck size={24} /></div>
          <p className="text-sm leading-7 text-muted">{l("إذا كان هناك حساب مطابق لهذا البريد فقد أرسلنا إليه رابط إعادة التعيين. تحقق من بريدك الوارد.", "If an account exists for that email, a reset link has been sent. Check your inbox.")}</p>
          {sent.dev_link && (
            <div className="rounded-2xl border border-gold/30 bg-gold/[0.07] p-3.5 text-start text-xs leading-6">
              <div className="font-bold text-gold">{l("رابط إعادة التعيين (وضع التطوير)", "Reset link (development mode)")}</div>
              <a href={sent.dev_link} className="link mt-1 block break-all font-mono text-[11px] ltr">{sent.dev_link}</a>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger">{error}</p>}
          <Field label={l("البريد الإلكتروني", "Email")} required>
            <input type="email" className="input ltr" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="email" required />
          </Field>
          <Button type="submit" className="h-12 w-full" loading={busy}>{l("إرسال رابط الاستعادة", "Send reset link")}</Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const { t, l, locale, to } = useI18n();
  const [sp] = useSearchParams();
  const token = sp.get("token") || "";
  const { toast } = useToast();
  const nav = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError(l("كلمة المرور يجب أن تكون ٨ أحرف على الأقل.", "Password must be at least 8 characters."));
    if (password !== confirm) return setError(l("كلمتا المرور غير متطابقتين.", "Passwords do not match."));
    setBusy(true);
    try {
      await post("/api/auth/reset-password", { token, password });
      toast(l("أُعيد تعيين كلمة المرور وأُلغيت جميع الجلسات. سجّل الدخول بكلمة المرور الجديدة.", "Password reset and all sessions revoked. Sign in with your new password."), "success");
      nav(to("/login"), { replace: true });
    } catch (err) {
      setError(errText(err, locale));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title={l("تعيين كلمة مرور جديدة", "Set a new password")} subtitle={l("اختر كلمة مرور قوية لا تقل عن ٨ أحرف. بعد الحفظ تُلغى جميع الجلسات الأخرى تلقائياً.", "Choose a strong password of at least 8 characters. On save, all other sessions are revoked automatically.")} icon={<LockKeyhole size={25} />} footer={<Link to={to("/login")} className="font-bold text-brand hover:underline">{l("العودة لتسجيل الدخول", "Back to sign in")}</Link>}>
      {!token ? (
        <p className="rounded-2xl border border-warning/30 bg-warn/10 p-4 text-center text-sm text-warn">{l("رابط إعادة التعيين غير مكتمل.", "The reset link is missing its token.")}</p>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertCircle size={15} className="mt-1 shrink-0" /> {error}</p>}
          <Field label={l("كلمة المرور الجديدة", "New password")} required>
            <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" placeholder="••••••••" />
          </Field>
          <Field label={l("تأكيد كلمة المرور", "Confirm password")} required>
            <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" placeholder="••••••••" />
          </Field>
          <Button type="submit" className="h-12 w-full" loading={busy}>{l("حفظ كلمة المرور الجديدة", "Save new password")}</Button>
        </form>
      )}
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const { t, l, locale, to } = useI18n();
  const [sp] = useSearchParams();
  const token = sp.get("token") || "";
  const { refresh, user } = useAuth();
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let alive = true;
    if (!token) {
      setState("error");
      setMessage(l("رابط التأكيد غير مكتمل.", "The verification link is missing its token."));
      return;
    }
    post("/api/auth/verify-email", { token })
      .then(() => {
        if (!alive) return;
        setState("ok");
        refresh();
      })
      .catch((e) => {
        if (!alive) return;
        setState("error");
        setMessage(errText(e, locale));
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  return (
    <AuthShell title={l("تأكيد البريد الإلكتروني", "Email verification")} icon={state === "ok" ? <CheckCircle2 size={25} /> : <Mail size={25} />}>
      {state === "loading" ? (
        <PageLoader label={l("جارٍ تأكيد بريدك…", "Verifying your email…")} />
      ) : state === "ok" ? (
        <div className="space-y-4 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 size={24} /></div>
          <p className="text-sm leading-7 text-muted">{l("تم تأكيد بريدك الإلكتروني بنجاح. أصبح بإمكانك استعادة كلمة المرور واستلام الإشعارات.", "Your email has been verified. You can now recover your password and receive notifications.")}</p>
          <div className="flex flex-col gap-2">
            <Link to={to("/browse")} className="btn-primary w-full">{l("استكشف المكتبة", "Explore the library")}</Link>
            <Link to={to("/settings")} className="btn-secondary w-full">{t("settings")}</Link>
          </div>
        </div>
      ) : (
        <div className="space-y-4 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-danger/15 text-danger"><AlertCircle size={24} /></div>
          <p className="text-sm leading-7 text-muted">{message}</p>
          {user && (
            <Button className="w-full" onClick={async () => { try { const d = await post("/api/auth/resend-verification", {}); if (d.verification?.dev_link) window.location.href = d.verification.dev_link; } catch { /* ignore */ } }}>{l("إعادة إرسال رابط التأكيد", "Resend verification link")}</Button>
          )}
          <Link to={to("/login")} className="btn-secondary w-full">{t("login")}</Link>
        </div>
      )}
    </AuthShell>
  );
}
