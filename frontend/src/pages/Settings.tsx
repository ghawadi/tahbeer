import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AlertTriangle, Bell, CheckCircle2, Globe2, KeyRound, MailCheck, Monitor, Moon, Palette, Save, ShieldCheck, Smartphone, Sun, Trash2, UserRound, Volume2 } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useTheme, useToast, type ThemePref } from "../context/AppContexts";
import { usePlayer } from "../context/PlayerContext";
import { errText, post, type Locale } from "../lib/api";
import { num } from "../lib/format";
import { Badge, Button, Field, PageLoader, Toggle, cn } from "../components/ui";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export default function SettingsPage() {
  const { t, l, locale, to } = useI18n();
  const { user, loading, patchMe, logout, refresh } = useAuth();
  const theme = useTheme();
  const player = usePlayer();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [notif, setNotif] = useState({ notify_inapp: true, notify_email: true, notify_sms: false });
  const [notifBusy, setNotifBusy] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [curPass, setCurPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [passBusy, setPassBusy] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [resendLink, setResendLink] = useState<string | null>(null);
  const [resendBusy, setResendBusy] = useState(false);
  const [delPass, setDelPass] = useState("");
  const [delConfirm, setDelConfirm] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
  }, [user, loading, nav, to, location.pathname, location.search]);
  useEffect(() => {
    if (!user) return;
    setName(user.name || "");
    setPhone(user.phone || "");
    setNotif({ notify_inapp: user.notify_inapp, notify_email: user.notify_email, notify_sms: user.notify_sms });
    setSpeed(user.playback_speed || 1);
  }, [user]);

  if (loading || !user) return <PageLoader />;

  const saveProfile = async () => {
    if (!name.trim()) return toast(l("الاسم مطلوب.", "Name is required."), "info");
    setProfileBusy(true);
    try {
      await patchMe({ name: name.trim(), phone: phone.trim() || null });
      toast(l("حُفظت بيانات الملف الشخصي.", "Profile saved."), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setProfileBusy(false);
    }
  };

  const changeLocale = async (loc: Locale) => {
    try {
      await patchMe({ locale: loc });
      const rest = location.pathname.replace(/^\/(ar|en)/, "") || "/settings";
      nav(`/${loc}${rest}`, { replace: true });
    } catch (e) {
      toast(errText(e, locale), "error");
    }
  };

  const saveNotifs = async () => {
    if (notif.notify_sms && !phone.trim() && !user.phone) {
      toast(l("أضف رقم جوالك أولاً لتفعيل إشعارات SMS.", "Add your phone number first to enable SMS notifications."), "info");
      return;
    }
    setNotifBusy(true);
    try {
      // Save phone along with preferences so SMS can be enabled in one step.
      if (phone.trim() !== (user.phone || "")) await patchMe({ phone: phone.trim() || null });
      await patchMe(notif);
      toast(l("حُفظت تفضيلات الإشعارات.", "Notification preferences saved."), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setNotifBusy(false);
    }
  };

  const saveSpeed = async (s: number) => {
    setSpeed(s);
    player.setSpeed(s, false);
    try {
      await patchMe({ playback_speed: s });
      toast(l("حُفظت سرعة التشغيل الافتراضية.", "Default playback speed saved."), "success");
    } catch (e) {
      toast(errText(e, locale), "error");
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    if (newPass.length < 8) return setPassError(l("كلمة المرور الجديدة يجب أن تكون ٨ أحرف على الأقل.", "New password must be at least 8 characters."));
    if (newPass !== confirmPass) return setPassError(l("كلمتا المرور الجديدتان غير متطابقتين.", "New passwords do not match."));
    setPassBusy(true);
    try {
      await post("/api/auth/change-password", { current_password: curPass, new_password: newPass });
      setCurPass(""); setNewPass(""); setConfirmPass("");
      toast(l("تم تغيير كلمة المرور وإلغاء جميع الجلسات الأخرى (بما فيها جلسات لوحة الفريق).", "Password changed and all other sessions revoked (including staff console sessions)."), "success");
    } catch (err) {
      setPassError(errText(err, locale));
    } finally {
      setPassBusy(false);
    }
  };

  const resendVerification = async () => {
    setResendBusy(true);
    try {
      const d = await post("/api/auth/resend-verification", {});
      if (d.already_verified) {
        toast(l("بريدك مؤكد بالفعل.", "Your email is already verified."), "info");
        await refresh();
      } else {
        setResendLink(d.verification?.dev_link || null);
        toast(l("أُرسل رابط التأكيد إلى بريدك.", "A verification link was sent to your email."), "success");
      }
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setResendBusy(false);
    }
  };

  const deleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setDelError(null);
    if (!delConfirm) return setDelError(l("أكّد رغبتك في حذف الحساب أولاً.", "Please confirm that you want to delete your account."));
    setDelBusy(true);
    try {
      await post("/api/me/delete", { password: delPass || null });
      toast(l("حُذف حسابك وأُخفيت بياناتك الشخصية مع الاحتفاظ بإحصاءات الاستماع بشكل مجهول الهوية.", "Your account was deleted and personal data removed while listening statistics are retained anonymously."), "success");
      useAuthSetNull();
    } catch (err) {
      setDelError(errText(err, locale));
    } finally {
      setDelBusy(false);
    }
  };
  const useAuthSetNull = () => {
    // logout only clears local state; the account is already deleted server-side, so avoid a failing logout call.
    window.location.href = to("/");
  };

  const themeOptions: { id: ThemePref; label: string; icon: React.ReactNode }[] = [
    { id: "light", label: t("light"), icon: <Sun size={16} /> },
    { id: "dark", label: t("dark"), icon: <Moon size={16} /> },
    { id: "system", label: t("system"), icon: <Monitor size={16} /> },
  ];

  return (
    <div className="container-page max-w-5xl py-7">
      <div className="mb-6">
        <div className="kicker"><UserRound size={14} /> {l("حسابك", "Your account")}</div>
        <h1 className="mt-1 font-display text-3xl font-bold sm:text-4xl">{t("settings")}</h1>
        <p className="mt-2 text-sm leading-7 text-muted">{l("تحكم في بياناتك وتفضيلاتك ولغتك ومظهرك وإشعاراتك وأمان حسابك.", "Manage your profile, preferences, language, appearance, notifications and account security.")}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Profile */}
        <section className="panel p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold"><UserRound size={19} className="text-gold" /> {l("الملف الشخصي", "Profile")}</h2>
          <div className="mt-4 space-y-4">
            <Field label={l("البريد الإلكتروني", "Email")}>
              <div className="flex flex-wrap items-center gap-2">
                <input className="input ltr flex-1" dir="ltr" value={user.email} disabled />
                {user.email_verified ? <Badge tone="success"><MailCheck size={12} /> {l("مؤكد", "Verified")}</Badge> : <Badge tone="danger">{l("غير مؤكد", "Unverified")}</Badge>}
              </div>
            </Field>
            {!user.email_verified && (
              <div className="rounded-2xl border border-warn/30 bg-warn/10 p-3.5 text-xs leading-6">
                <p className="text-ink/80">{l("بريدك غير مؤكد بعد. تأكيد البريد مطلوب لاستعادة كلمة المرور وتلقي الرسائل.", "Your email is not verified yet. Verification is needed for password recovery and email delivery.")}</p>
                <Button size="sm" variant="secondary" className="mt-2" onClick={resendVerification} loading={resendBusy}>{l("إعادة إرسال رابط التأكيد", "Resend verification link")}</Button>
                {resendLink && <a href={resendLink} className="link mt-2 block break-all font-mono text-[11px] ltr">{resendLink}</a>}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={l("الاسم", "Name")} required>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              </Field>
              <Field label={l("رقم الجوال (لإشعارات SMS)", "Phone number (for SMS notifications)")} hint={l("اختياري — يُستخدم فقط لإشعارات الحساب التي تفعّلها.", "Optional — used only for account notifications you enable.")}>
                <input className="input ltr" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={24} placeholder="+9665xxxxxxxx" />
              </Field>
            </div>
            <Button onClick={saveProfile} loading={profileBusy} icon={<Save size={16} />}>{t("save")}</Button>
          </div>
        </section>

        {/* Appearance & language */}
        <section className="panel p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold"><Palette size={19} className="text-gold" /> {l("المظهر واللغة", "Appearance & language")}</h2>
          <div className="mt-4 space-y-5">
            <div>
              <div className="label">{t("theme")}</div>
              <div className="grid grid-cols-3 gap-2">
                {themeOptions.map((opt) => (
                  <button key={opt.id} type="button" onClick={() => theme.setPref(opt.id)} className={cn("flex flex-col items-center gap-2 rounded-2xl border px-3 py-3.5 text-xs font-semibold transition", theme.pref === opt.id ? "border-gold/60 bg-gold/10 text-gold" : "border-line bg-bg/40 text-muted hover:bg-surface2")} aria-pressed={theme.pref === opt.id}>
                    {opt.icon}
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-5 text-muted">{l("يُطبَّق المظهر قبل أول رسم للصفحة دون وميض، ويُحفظ لحسابك وعلى هذا المتصفح.", "Theme is applied before first paint with no flash, saved to your account and remembered in this browser.")}</p>
            </div>
            <div>
              <div className="label">{t("language")}</div>
              <div className="grid grid-cols-2 gap-2">
                {(["ar", "en"] as Locale[]).map((loc) => (
                  <button key={loc} type="button" onClick={() => changeLocale(loc)} className={cn("flex items-center justify-center gap-2 rounded-2xl border px-3 py-3 text-sm font-semibold transition", locale === loc ? "border-brand/60 bg-brand/10 text-brand" : "border-line bg-bg/40 text-muted hover:bg-surface2")} aria-pressed={locale === loc}>
                    <Globe2 size={16} /> {loc === "ar" ? "العربية (RTL)" : "English (LTR)"}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Notifications */}
        <section className="panel p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold"><Bell size={19} className="text-gold" /> {l("الإشعارات", "Notifications")}</h2>
          <p className="mt-1 text-xs leading-6 text-muted">{l("اختر القنوات التي تصلك عليها إشعارات الموافقة على الرفع أو رفضه، واعتماد طلبات التصحيح أو رفضها، والردود على الملاحظات.", "Choose the channels for upload approvals/rejections, correction decisions and feedback responses.")}</p>
          <div className="mt-4 space-y-3">
            {[
              { key: "notify_inapp" as const, icon: <Bell size={17} />, ar: "إشعارات داخل التطبيق", en: "In-app notifications", descAr: "تظهر في جرس الإشعارات داخل المنصة.", descEn: "Shown under the notification bell on the platform." },
              { key: "notify_email" as const, icon: <MailCheck size={17} />, ar: "البريد الإلكتروني", en: "Email", descAr: "تُرسل إلى بريد حسابك.", descEn: "Sent to your account email." },
              { key: "notify_sms" as const, icon: <Smartphone size={17} />, ar: "رسائل SMS", en: "SMS", descAr: "تُرسل إلى رقم جوالك المحفوظ.", descEn: "Sent to your saved phone number." },
            ].map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-3 rounded-2xl border border-line/70 bg-bg/35 px-3.5 py-3">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 text-gold">{row.icon}</span>
                  <div>
                    <div className="text-sm font-bold">{l(row.ar, row.en)}</div>
                    <div className="text-[11px] text-muted">{l(row.descAr, row.descEn)}</div>
                  </div>
                </div>
                <Toggle checked={notif[row.key]} onChange={(v) => setNotif((prev) => ({ ...prev, [row.key]: v }))} label={l(row.ar, row.en)} />
              </div>
            ))}
            <Button onClick={saveNotifs} loading={notifBusy} icon={<Save size={16} />}>{t("save")}</Button>
          </div>
        </section>

        {/* Playback */}
        <section className="panel p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold"><Volume2 size={19} className="text-gold" /> {l("التشغيل", "Playback")}</h2>
          <div className="mt-4">
            <div className="label">{l("سرعة التشغيل الافتراضية (0.5× – 2×)", "Default playback speed (0.5× – 2×)")}</div>
            <div className="flex flex-wrap gap-2">
              {SPEEDS.map((s) => (
                <button key={s} type="button" onClick={() => saveSpeed(s)} className={cn("rounded-full border px-4 py-2 text-sm font-bold transition", Math.abs(speed - s) < 0.01 ? "border-gold/60 bg-gold/15 text-gold" : "border-line bg-bg/40 text-muted hover:bg-surface2")} aria-pressed={Math.abs(speed - s) < 0.01} dir="ltr">
                  {s}×
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-5 text-muted">{l("تُحفظ السرعة لحسابك، ويمكن تغييرها مؤقتاً من المشغّل في أي وقت.", "Your speed is saved to your account and can be changed temporarily from the player at any time.")}</p>
          </div>
          <div className="mt-5 rounded-2xl bg-surface2/60 p-3.5 text-xs leading-6 text-muted">
            {l("حجم الصوت والكتم يُحفظان على هذا المتصفح. يمكنك التبديل بين 0.5× و1× و1.25× و1.5× و1.75× و2× من المشغّل.", "Volume and mute are remembered in this browser. The player offers 0.5×, 0.75×, 1×, 1.25×, 1.5×, 1.75× and 2×.")}
          </div>
        </section>

        {/* Password */}
        <section className="panel p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold"><KeyRound size={19} className="text-gold" /> {l("تغيير كلمة المرور", "Change password")}</h2>
          <form onSubmit={changePassword} className="mt-4 space-y-3.5">
            {passError && <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger">{passError}</p>}
            <Field label={l("كلمة المرور الحالية", "Current password")} required>
              <input type="password" className="input ltr" dir="ltr" value={curPass} onChange={(e) => setCurPass(e.target.value)} autoComplete="current-password" />
            </Field>
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field label={l("كلمة المرور الجديدة", "New password")} required hint={l("٨ أحرف على الأقل.", "At least 8 characters.")}>
                <input type="password" className="input ltr" dir="ltr" value={newPass} onChange={(e) => setNewPass(e.target.value)} autoComplete="new-password" />
              </Field>
              <Field label={l("تأكيد كلمة المرور", "Confirm password")} required>
                <input type="password" className="input ltr" dir="ltr" value={confirmPass} onChange={(e) => setConfirmPass(e.target.value)} autoComplete="new-password" />
              </Field>
            </div>
            <Button type="submit" loading={passBusy} icon={<ShieldCheck size={16} />}>{l("تغيير كلمة المرور", "Change password")}</Button>
            <p className="text-[11px] leading-5 text-muted">{l("عند التغيير تُلغى جميع الجلسات الأخرى على كل الأجهزة، بما فيها جلسات لوحة الفريق.", "Changing your password revokes every other session on all devices, including staff console sessions.")}</p>
          </form>
        </section>

        {/* Danger zone */}
        <section className="panel border-danger/30 p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold text-danger"><AlertTriangle size={19} /> {l("حذف الحساب", "Delete account")}</h2>
          <p className="mt-2 text-xs leading-6 text-muted">
            {l("سيُحذف حسابك وبياناتك الشخصية (المفضلة، القوائم، التقييمات، الملاحظات، الإشعارات) نهائياً. تُحتسب إحصاءات الاستماع والتحليلات بشكل مجهول الهوية دون ربطها بك. لا يمكن حذف الحساب إذا كان يملك طلبات رفع أو طلبات تصحيح.", "Your account and personal data (favorites, playlists, ratings, notes, notifications) are permanently removed. Listening history and analytics are retained anonymised without linking to you. Accounts that own upload or correction records cannot be deleted.")}
          </p>
          <form onSubmit={deleteAccount} className="mt-4 space-y-3.5">
            {delError && <p className="rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger">{delError}</p>}
            <Field label={l("كلمة المرور الحالية (إن وُجدت)", "Current password (if any)")}>
              <input type="password" className="input ltr" dir="ltr" value={delPass} onChange={(e) => setDelPass(e.target.value)} autoComplete="current-password" />
            </Field>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-danger/25 bg-danger/[0.05] p-3.5 text-xs leading-6">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-[rgb(var(--c-danger))]" checked={delConfirm} onChange={(e) => setDelConfirm(e.target.checked)} />
              <span>{l("أفهم أن حذف الحساب نهائي ولا يمكن التراجع عنه.", "I understand that deleting my account is permanent and irreversible.")}</span>
            </label>
            <Button type="submit" variant="danger" loading={delBusy} disabled={!delConfirm} icon={<Trash2 size={16} />}>{l("حذف حسابي نهائياً", "Permanently delete my account")}</Button>
          </form>
        </section>
      </div>
    </div>
  );
}
