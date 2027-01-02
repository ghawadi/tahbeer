import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Check,
  Download,
  Edit3,
  Heart,
  ListMusic,
  MapPin,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Share2,
  Star,
  Trash2,
  UserRound,
} from "lucide-react";
import { useI18n, localizedName } from "../lib/i18n";
import { useAuth, useToast } from "../context/AppContexts";
import { usePlayer } from "../context/PlayerContext";
import { del, errText, get, post, put, type Track } from "../lib/api";
import { compactNum, countPhrase, formatDuration, formatDualDate, formatDurationWords, num } from "../lib/format";
import { Badge, Button, Cover, Field, Modal, Spinner, StatusBadge, cn } from "./ui";
import { formatHadithRefsText } from "./QuranRefs";

// Live play count updates from telemetry.
export function useLivePlayCount(trackId: string, initial: number): number {
  const [count, setCount] = useState(initial);
  useEffect(() => setCount(initial), [initial, trackId]);
  useEffect(() => {
    const handler = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (d && d.trackId === trackId && typeof d.play_count === "number") setCount(d.play_count);
    };
    window.addEventListener("tb-play-count", handler);
    return () => window.removeEventListener("tb-play-count", handler);
  }, [trackId]);
  return count;
}

export function performerLine(track: Track, locale: "ar" | "en"): string {
  return (track.performers || []).map((p) => (locale === "ar" ? p.name_ar : p.name_en || p.name_ar)).join(locale === "ar" ? "، " : ", ");
}

export function trackPlace(track: Track, locale: "ar" | "en"): string {
  if (!track.place) return "";
  return locale === "ar" ? track.place.display_ar || track.place.name_ar : track.place.display_en || track.place.name_ar;
}

// ---------------------------------------------------------------------------
// Favorite
// ---------------------------------------------------------------------------
function useFavoriteAction(track: Track, onChanged?: (fav: boolean) => void) {
  const { l, to, locale } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [fav, setFav] = useState(!!track.viewer?.is_favorite);
  const [busy, setBusy] = useState(false);
  useEffect(() => setFav(!!track.viewer?.is_favorite), [track.viewer?.is_favorite, track.id]);
  const toggle = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      toast(l("سجّل الدخول لحفظ التسجيلات في المفضلة.", "Sign in to save recordings to your favorites."), "info");
      nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    if (busy) return;
    setBusy(true);
    const next = !fav;
    setFav(next);
    try {
      if (next) await post(`/api/favorites/${track.id}`, {});
      else await del(`/api/favorites/${track.id}`);
      onChanged?.(next);
      window.dispatchEvent(new CustomEvent("tb-library-changed"));
    } catch (err) {
      setFav(!next);
      toast(errText(err, locale), "error");
    } finally {
      setBusy(false);
    }
  };
  return { fav, busy, toggle };
}

export function FavoriteButton({ track, onChanged, className, withLabel }: { track: Track; onChanged?: (fav: boolean) => void; className?: string; withLabel?: boolean }) {
  const { t } = useI18n();
  const { fav, busy, toggle } = useFavoriteAction(track, onChanged);
  if (withLabel) {
    return (
      <Button variant="secondary" onClick={toggle as any} loading={busy} icon={<Heart size={16} className={fav ? "fill-gold text-gold" : ""} />}>
        {fav ? t("unfavorite") : t("favorite")}
      </Button>
    );
  }
  return (
    <button type="button" onClick={toggle} className={cn("btn-icon h-9 w-9", fav && "border-gold/60 text-gold", className)} aria-label={fav ? t("unfavorite") : t("favorite")} title={fav ? t("unfavorite") : t("favorite")}>
      <Heart size={16} className={fav ? "fill-current" : ""} />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Add to playlist
// ---------------------------------------------------------------------------
export function AddToPlaylistModal({ open, onClose, track, onChanged }: { open: boolean; onClose: () => void; track: Track | null; onChanged?: () => void }) {
  const { t, l, locale, to } = useI18n();
  const { toast } = useToast();
  const nav = useNavigate();
  const [playlists, setPlaylists] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [inIds, setInIds] = useState<Set<string>>(new Set());
  const [newName, setNewName] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await get("/api/playlists");
      setPlaylists(d.items || []);
      if (track) {
        const fresh = await get(`/api/tracks/${track.id}`).catch(() => null);
        const ids = fresh?.track?.viewer?.playlist_ids || track.viewer?.playlist_ids || [];
        setInIds(new Set(ids));
      }
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setLoading(false);
    }
  }, [track, toast, locale]);

  useEffect(() => {
    if (open) {
      setNewName("");
      load();
    }
  }, [open, load]);

  const createAndAdd = async () => {
    if (!newName.trim() || !track) return;
    setCreating(true);
    try {
      const d = await post("/api/playlists", { name: newName.trim(), description: "" });
      const pid = d.playlist.id;
      await post(`/api/playlists/${pid}/items`, { track_id: track.id });
      setNewName("");
      setInIds((prev) => new Set(prev).add(pid));
      toast(l("أُنشئت قائمة التشغيل وأُضيف التسجيل.", "Playlist created and recording added."), "success");
      onChanged?.();
      load();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setCreating(false);
    }
  };

  const toggle = async (pid: string) => {
    if (!track) return;
    setBusyId(pid);
    try {
      if (inIds.has(pid)) {
        await del(`/api/playlists/${pid}/items/${track.id}`);
        setInIds((prev) => {
          const n = new Set(prev);
          n.delete(pid);
          return n;
        });
      } else {
        await post(`/api/playlists/${pid}/items`, { track_id: track.id });
        setInIds((prev) => new Set(prev).add(pid));
      }
      onChanged?.();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={l("إضافة إلى قائمة تشغيل", "Add to playlist")} size="sm">
      {loading ? (
        <div className="flex justify-center py-8"><Spinner /></div>
      ) : (
        <div className="space-y-4">
          <div className="flex gap-2">
            <input className="input" placeholder={l("اسم قائمة تشغيل جديدة", "New playlist name")} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} onKeyDown={(e) => e.key === "Enter" && createAndAdd()} />
            <Button onClick={createAndAdd} loading={creating} disabled={!newName.trim()} icon={<Plus size={16} />}>{l("إنشاء", "Create")}</Button>
          </div>
          {!playlists.length ? (
            <p className="rounded-2xl bg-surface2 p-4 text-sm text-muted">{l("لا توجد قوائم تشغيل بعد. أنشئ أول قائمة بالأعلى.", "No playlists yet. Create your first one above.")}</p>
          ) : (
            <ul className="space-y-2">
              {playlists.map((pl) => {
                const contains = inIds.has(pl.id);
                return (
                  <li key={pl.id}>
                    <button onClick={() => toggle(pl.id)} disabled={busyId === pl.id} className={cn("flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-start transition hover:bg-surface2", contains ? "border-brand/50 bg-brand/10" : "border-line")}>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{pl.name}</span>
                        <span className="text-xs text-muted">{countPhrase(pl.item_count, locale, "recording")}</span>
                      </span>
                      {busyId === pl.id ? <Spinner size={16} /> : contains ? <Check size={18} className="text-brand" /> : <Plus size={18} className="text-muted" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <button className="link text-xs" onClick={() => { onClose(); nav(to("/library")); }}>{l("إدارة قوائم التشغيل في المكتبة", "Manage playlists in your library")}</button>
        </div>
      )}
    </Modal>
  );
}

export function AddToPlaylistButton({ track, className, onChanged }: { track: Track; className?: string; onChanged?: () => void }) {
  const { t, l, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={cn("btn-icon h-9 w-9", className)}
        aria-label={l("أضف إلى قائمة تشغيل", "Add to playlist")}
        title={l("أضف إلى قائمة تشغيل", "Add to playlist")}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!user) {
            toast(l("سجّل الدخول لإضافة التسجيلات إلى قوائم التشغيل.", "Sign in to add recordings to playlists."), "info");
            nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
            return;
          }
          setOpen(true);
        }}
      >
        <ListMusic size={16} />
      </button>
      {open && <AddToPlaylistModal open={open} onClose={() => setOpen(false)} track={track} onChanged={onChanged} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Private rating + comment
// ---------------------------------------------------------------------------
export function Stars({ value, onChange, size = 20, readOnly }: { value: number | null; onChange?: (v: number) => void; size?: number; readOnly?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  return (
    <div className="inline-flex items-center gap-0.5" dir="ltr" onMouseLeave={() => setHover(null)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          disabled={readOnly}
          onMouseEnter={() => !readOnly && setHover(n)}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onChange?.(n);
          }}
          className={cn("rounded p-0.5 transition", !readOnly && "hover:scale-110", readOnly && "cursor-default")}
          aria-label={`${n} / 5`}
        >
          <Star size={size} className={cn("transition", n <= shown ? "fill-gold text-gold" : "text-line")} strokeWidth={1.8} />
        </button>
      ))}
    </div>
  );
}

export function RateModal({ open, onClose, track, onChanged }: { open: boolean; onClose: () => void; track: Track; onChanged?: () => void }) {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [rating, setRating] = useState<number | null>(track.viewer?.rating ?? null);
  const [comment, setComment] = useState(track.viewer?.comment || "");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) {
      setRating(track.viewer?.rating ?? null);
      setComment(track.viewer?.comment || "");
    }
  }, [open, track.viewer?.rating, track.viewer?.comment]);
  const save = async (clear = false) => {
    setSaving(true);
    try {
      const r = clear ? null : rating;
      const c = clear ? null : comment.trim() || null;
      await put(`/api/tracks/${track.id}/rating`, { rating: r });
      await put(`/api/tracks/${track.id}/comment`, { body: c });
      toast(clear ? l("مُسحت تقييمك وملاحظتك الخاصة.", "Your private rating and note were cleared.") : l("حُفظ تقييمك وملاحظتك بشكل خاص.", "Your private rating and note were saved privately."), "success");
      onChanged?.();
      onClose();
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={l("تقييمك الخاص", "Your private rating")}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => save(true)} disabled={saving}>{l("مسح التقييم", "Clear")}</Button>
          <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
          <Button onClick={() => save(false)} loading={saving}>{t("save")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-2xl bg-surface2/70 p-4 text-sm leading-6 text-muted">
          {l("تقييمك وملاحظتك خاصان بك وحدك. لا يظهران للآخرين ولا يُفهرسان، ولا يُكتبان في النسخ الرئيسية — يُضافان فقط إلى نسخة التنزيل الخاصة بك عند تنزيل التسجيل.", "Your rating and note are private to you. They are never shown to others or indexed, and never written to masters — they are embedded only in your own download copy when you download the recording.")}
        </div>
        <div className="flex flex-col items-center gap-2 py-2">
          <Stars value={rating} onChange={setRating} size={34} />
          <button className="text-xs text-muted underline-offset-4 hover:underline" onClick={() => setRating(null)}>{l("بدون تقييم", "No rating")}</button>
        </div>
        <Field label={l("ملاحظة خاصة (اختيارية، حتى 4000 حرف)", "Private note (optional, up to 4,000 characters)")}>
          <textarea className="input min-h-[110px] resize-y" maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={l("ما الذي لفت انتباهك في هذه التلاوة؟", "What stood out to you in this recording?")} />
        </Field>
      </div>
    </Modal>
  );
}

export function RateButton({ track, onChanged, className }: { track: Track; onChanged?: () => void; className?: string }) {
  const { l, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState<number | null>(track.viewer?.rating ?? null);
  useEffect(() => setRating(track.viewer?.rating ?? null), [track.viewer?.rating]);
  return (
    <>
      <button
        type="button"
        className={cn("btn-icon h-9 w-9", rating && "border-gold/60 text-gold", className)}
        aria-label={l("قيّم التسجيل", "Rate recording")}
        title={l("قيّم التسجيل", "Rate recording")}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!user) {
            toast(l("سجّل الدخول لتقييم التسجيلات بشكل خاص.", "Sign in to rate recordings privately."), "info");
            nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
            return;
          }
          setOpen(true);
        }}
      >
        <Star size={16} className={rating ? "fill-current" : ""} />
      </button>
      {open && <RateModal open={open} onClose={() => setOpen(false)} track={track} onChanged={onChanged} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Share & download
// ---------------------------------------------------------------------------
export function ShareButton({ track, className, withLabel }: { track: Track; className?: string; withLabel?: boolean }) {
  const { l, locale, to } = useI18n();
  const { toast } = useToast();
  const url = `${location.origin}${to(`/tracks/${track.slug || track.id}`)}`;
  const share = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      if (navigator.share) {
        await navigator.share({ title: track.title, text: `${track.title} — ${performerLine(track, locale)}`, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      toast(l("نُسخ رابط التسجيل.", "Recording link copied."), "success");
    } catch {
      /* user cancelled share */
    }
  };
  if (withLabel) return <Button variant="secondary" onClick={share as any} icon={<Share2 size={16} />}>{l("مشاركة", "Share")}</Button>;
  return (
    <button type="button" className={cn("btn-icon h-9 w-9", className)} aria-label={l("مشاركة", "Share")} title={l("مشاركة", "Share")} onClick={share}>
      <Share2 size={16} />
    </button>
  );
}

function useTrackDownload(track: Track) {
  const { l, locale, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [status, setStatus] = useState<"idle" | "queued" | "ready" | "error">("idle");
  const timerRef = useRef<number | null>(null);
  const stopPolling = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };
  useEffect(() => () => stopPolling(), []);
  useEffect(() => {
    if (status !== "queued") stopPolling();
  }, [status]);

  const poll = useCallback(
    async (tries = 0) => {
      if (tries > 80) {
        setStatus("error");
        toast(l("استغرق إعداد نسختك وقتاً أطول من المتوقع. حاول مرة أخرى.", "Preparing your copy took too long. Please try again."), "error");
        return;
      }
      try {
        const d = await get(`/api/downloads/${track.id}/status`);
        if (d.status === "READY" && d.download_url) {
          setStatus("ready");
          window.location.href = d.download_url;
          toast(l("نسختك الخاصة جاهزة — بدأ التنزيل. الرابط مؤقت.", "Your private copy is ready — download started. The link is time-limited."), "success");
          window.setTimeout(() => setStatus("idle"), 4000);
          return;
        }
        if (d.status === "FAILED" || d.status === "STALE" || d.status === "NONE") {
          setStatus("error");
          toast(l("تعذّر إعداد نسخة التنزيل. حاول مرة أخرى.", "Could not prepare your download copy. Please try again."), "error");
          return;
        }
        timerRef.current = window.setTimeout(() => poll(tries + 1), 1300);
      } catch (e) {
        setStatus("error");
        toast(errText(e, locale), "error");
      }
    },
    [track.id, toast, l, locale]
  );

  const start = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      toast(l("سجّل الدخول لتنزيل التسجيلات.", "Sign in to download recordings."), "info");
      nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    if (status === "queued") return;
    setStatus("queued");
    try {
      const d = await post(`/api/downloads/${track.id}`, {});
      if (d.status === "READY" && d.download_url) {
        setStatus("ready");
        window.location.href = d.download_url;
        toast(l("نسختك الخاصة جاهزة — بدأ التنزيل. الرابط مؤقت.", "Your private copy is ready — download started. The link is time-limited."), "success");
        window.setTimeout(() => setStatus("idle"), 4000);
      } else {
        poll(0);
      }
    } catch (err) {
      setStatus("error");
      toast(errText(err, locale), "error");
    }
  };

  const label = status === "queued" ? l("تجهيز نسختك…", "Preparing your copy…") : status === "ready" ? l("بدأ التنزيل", "Download started") : l("تنزيل", "Download");
  return { status, start, label };
}

export function DownloadButton({ track, className, withLabel }: { track: Track; className?: string; withLabel?: boolean }) {
  const { status, start, label } = useTrackDownload(track);
  if (withLabel) {
    return (
      <Button variant="secondary" onClick={start as any} icon={status === "queued" ? <Spinner size={15} /> : <Download size={16} />} disabled={status === "queued"}>
        {label}
      </Button>
    );
  }
  return (
    <button type="button" className={cn("btn-icon h-9 w-9", className)} aria-label={label} title={label} onClick={start} disabled={status === "queued"}>
      {status === "queued" ? <Spinner size={15} /> : <Download size={16} />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Full action cluster
// ---------------------------------------------------------------------------
export function TrackActions({ track, onChanged, compact, className }: { track: Track; onChanged?: () => void; compact?: boolean; className?: string }) {
  const [refreshKey, setRefreshKey] = useState(0);
  const changed = () => {
    setRefreshKey((k) => k + 1);
    onChanged?.();
  };
  return (
    <div className={cn("flex items-center gap-1.5", className)} onClick={(e) => e.stopPropagation()}>
      <FavoriteButton track={track} onChanged={changed} className={compact ? "h-8 w-8" : ""} />
      <AddToPlaylistButton track={track} className={compact ? "h-8 w-8" : ""} onChanged={changed} />
      <RateButton track={track} className={compact ? "h-8 w-8" : ""} onChanged={changed} />
      <DownloadButton track={track} className={compact ? "h-8 w-8" : ""} />
      {!compact && <ShareButton track={track} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Track card 3-dot actions menu
// ---------------------------------------------------------------------------
function TrackCardMenu({
  track,
  onChanged,
  staff,
  onEdit,
}: {
  track: Track;
  onChanged?: () => void;
  staff?: boolean;
  onEdit?: (track: Track) => void;
}) {
  const { t, l, to } = useI18n();
  const { user } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const { fav, busy: favBusy, toggle: toggleFavorite } = useFavoriteAction(track, onChanged);
  const { status: downloadStatus, start: startDownload, label: downloadLabel } = useTrackDownload(track);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const needLogin = (messageAr: string, messageEn: string) => {
    toast(l(messageAr, messageEn), "info");
    nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`);
  };
  const itemCls =
    "flex w-full items-center gap-2 rounded-xl px-3 py-2 text-start text-xs font-semibold text-ink transition hover:bg-surface2 disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <>
      <div ref={menuRef} className="relative" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="btn-icon h-8 w-8"
          onClick={() => setOpen((v) => !v)}
          aria-label={l("خيارات التسجيل", "Recording actions")}
          aria-haspopup="menu"
          aria-expanded={open}
          title={l("خيارات التسجيل", "Recording actions")}
        >
          <MoreHorizontal size={16} />
        </button>
        {open && (
          <div
            role="menu"
            aria-label={l("خيارات التسجيل", "Recording actions")}
            className="absolute bottom-full end-0 z-40 mb-1.5 w-48 rounded-2xl border border-line bg-surface p-1 shadow-lift"
          >
            <button
              type="button"
              role="menuitem"
              className={itemCls}
              disabled={favBusy}
              onClick={async (e) => {
                await toggleFavorite(e);
                setOpen(false);
              }}
            >
              <Heart size={15} className={fav ? "fill-gold text-gold" : "text-muted"} />
              {fav ? t("unfavorite") : t("favorite")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemCls}
              onClick={() => {
                setOpen(false);
                if (!user) {
                  needLogin("سجّل الدخول لإضافة التسجيلات إلى قوائم التشغيل.", "Sign in to add recordings to playlists.");
                  return;
                }
                setPlaylistOpen(true);
              }}
            >
              <ListMusic size={15} className="text-muted" />
              {l("إضافة إلى قائمة تشغيل", "Add to playlist")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemCls}
              onClick={() => {
                setOpen(false);
                if (!user) {
                  needLogin("سجّل الدخول لتقييم التسجيلات بشكل خاص.", "Sign in to rate recordings privately.");
                  return;
                }
                setRateOpen(true);
              }}
            >
              <Star size={15} className="text-muted" />
              {l("تقييم التسجيل", "Rate recording")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={itemCls}
              disabled={downloadStatus === "queued"}
              onClick={(e) => {
                void startDownload(e);
                setOpen(false);
              }}
            >
              {downloadStatus === "queued" ? <Spinner size={14} /> : <Download size={15} className="text-muted" />}
              {downloadLabel}
            </button>
            {staff && onEdit && (
              <button
                type="button"
                role="menuitem"
                className={itemCls}
                onClick={() => {
                  setOpen(false);
                  onEdit(track);
                }}
              >
                <Edit3 size={15} className="text-muted" />
                {t("edit")}
              </button>
            )}
          </div>
        )}
      </div>
      {playlistOpen && <AddToPlaylistModal open={playlistOpen} onClose={() => setPlaylistOpen(false)} track={track} onChanged={onChanged} />}
      {rateOpen && <RateModal open={rateOpen} onClose={() => setRateOpen(false)} track={track} onChanged={onChanged} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Play overlay button
// ---------------------------------------------------------------------------
export function PlayPauseOverlay({ track, queue, size = "md", className }: { track: Track; queue?: Track[]; size?: "sm" | "md" | "lg"; className?: string }) {
  const { current, isPlaying, playTrack, togglePlay, loading } = usePlayer();
  const { l } = useI18n();
  const isCurrent = current?.id === track.id;
  const playing = isCurrent && isPlaying;
  const dims = { sm: "h-9 w-9", md: "h-12 w-12", lg: "h-16 w-16" }[size];
  const iconSize = { sm: 15, md: 20, lg: 26 }[size];
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isCurrent) togglePlay();
        else playTrack(track, { queue: queue && queue.length ? queue : [track] });
      }}
      className={cn("inline-flex items-center justify-center rounded-full bg-gold text-[#1b1407] shadow-lift transition hover:scale-105 active:scale-95", dims, className)}
      aria-label={playing ? l("إيقاف مؤقت", "Pause") : l("تشغيل", "Play")}
      title={playing ? l("إيقاف مؤقت", "Pause") : l("تشغيل", "Play")}
    >
      {isCurrent && loading ? <Spinner size={iconSize - 2} className="text-[#1b1407]" /> : playing ? <Pause size={iconSize} className="fill-current" /> : <Play size={iconSize} className="fill-current ms-0.5" />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Track card (grid)
// ---------------------------------------------------------------------------
export function TrackCard({
  track,
  queue,
  index = 0,
  staff,
  selected,
  onSelect,
  onChanged,
  onEdit,
  compact,
}: {
  track: Track;
  queue?: Track[];
  index?: number;
  staff?: boolean;
  selected?: boolean;
  onSelect?: (id: string) => void;
  onChanged?: () => void;
  onEdit?: (track: Track) => void;
  compact?: boolean;
}) {
  const { locale, l, t, lf, to } = useI18n();
  const { current, isPlaying, togglePlay } = usePlayer();
  const plays = useLivePlayCount(track.id, track.play_count || 0);
  const isCurrent = current?.id === track.id;
  const date = formatDualDate(track.recording, locale);
  const href = to(`/tracks/${track.slug || track.id}`);
  const genreLabel = track.genre ? (locale === "ar" ? track.genre.name_ar : track.genre.name_en || track.genre.name_ar) : "";
  const placeText = trackPlace(track, locale);
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.32, delay: Math.min(index * 0.035, 0.25) }}
      className={cn("group relative flex h-full flex-col overflow-hidden rounded-3xl border bg-surface/90 shadow-soft transition duration-300 hover:-translate-y-1 hover:shadow-lift", isCurrent ? "border-gold/70 ring-1 ring-gold/30" : "border-line/80", selected && "border-brand ring-2 ring-brand/30")}
    >
      <div className="relative">
        <Link to={href} className="block" aria-label={track.title}>
          <Cover track={track} rounded="rounded-none" className="transition duration-500 group-hover:brightness-95" iconSize={30} />
        </Link>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-80" />
        <div className="absolute start-3 top-3 flex flex-wrap gap-1.5">
          {genreLabel && (
            <span className="rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">
              {genreLabel}
            </span>
          )}
          {staff && track.status !== "READY" && <StatusBadge status={track.status} staff />}
          {staff && <span className="rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur">v{num(track.version, locale)}</span>}
        </div>
        {onSelect && (
          <label className="absolute end-3 top-3 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-black/45 backdrop-blur" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--c-gold))]" checked={!!selected} onChange={() => onSelect(track.id)} aria-label={l("تحديد التسجيل", "Select recording")} />
          </label>
        )}
        <div className="absolute bottom-3 end-3 flex items-center gap-2">
          {track.has_lyrics && <span className="rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-semibold text-goldsoft backdrop-blur">{l("كلمات متزامنة", "Synced lyrics")}</span>}
          <PlayPauseOverlay track={track} queue={queue} size="md" className="translate-y-1 opacity-90 transition group-hover:translate-y-0 group-hover:opacity-100" />
        </div>
        <span className="absolute bottom-4 start-3 rounded-full bg-black/50 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur" dir={locale === "ar" ? "rtl" : "ltr"}>{formatDuration(track.duration_sec, locale)}</span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="min-w-0">
          <Link to={href} className="line-clamp-2 font-display text-[17px] font-bold leading-7 text-ink transition hover:text-brand" title={track.title}>
            {track.title}
          </Link>
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-sm text-muted">
            <UserRound size={14} className="shrink-0 text-gold" />
            <span className="truncate" title={performerLine(track, locale)}>
              {(track.performers || []).length ? (
                track.performers.slice(0, 3).map((p, i) => (
                  <React.Fragment key={p.id}>
                    {i > 0 && <span className="text-line"> • </span>}
                    <Link to={to(`/performers/${p.id}`)} className="transition hover:text-brand" onClick={(e) => e.stopPropagation()}>
                      {locale === "ar" ? p.name_ar : p.name_en || p.name_ar}
                    </Link>
                  </React.Fragment>
                ))
              ) : (
                <span>{l("مؤدٍ غير معروف", "Unknown performer")}</span>
              )}
            </span>
          </div>
          <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted">
            <MapPin size={13} className="shrink-0 text-gold" />
            <span className="truncate" title={placeText}>{placeText || l("مكان التسجيل غير معروف", "Recording place unknown")}</span>
          </div>
        </div>
        {track.audio_type?.id === "hadith" && (track.hadith_book || track.hadith_refs?.length || track.subtitle_ref) && (
          <div className="rounded-xl border border-brand/20 bg-brand/[0.06] px-2.5 py-1.5 text-[11px] leading-5">
            {track.hadith_book && <div className="font-bold text-brand">{l("كتاب", "Book")}: {track.hadith_book}</div>}
            {track.hadith_refs?.length ? (
              <div className="line-clamp-2 text-muted">{formatHadithRefsText(track.hadith_refs, locale).join(locale === "ar" ? "، " : "; ")}</div>
            ) : (
              track.subtitle_ref && <div className="line-clamp-2 text-muted">{track.subtitle_ref}</div>
            )}
          </div>
        )}
        {track.recommendation && (
          <p className="rounded-xl border border-gold/25 bg-gold/5 px-2.5 py-1.5 text-[11px] leading-5 text-gold">
            {locale === "ar" ? track.recommendation.explanation_ar : track.recommendation.explanation_en}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between gap-2 pt-2">
          <div className="min-w-0 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              <Play size={11} className="fill-current" /> {compactNum(plays, locale)}
            </span>
            {date.long && <span className="mx-1.5 text-line">•</span>}
            {date.long && <span title={date.long}>{date.hijri || date.gregorian}</span>}
          </div>
          <TrackCardMenu track={track} onChanged={onChanged} staff={staff} onEdit={onEdit} />
        </div>
      </div>
    </motion.article>
  );
}

// ---------------------------------------------------------------------------
// Track row (lists, queue candidates)
// ---------------------------------------------------------------------------
export function TrackRow({ track, queue, index = 0, onChanged, staff, onEdit, right, showActions = true, selected, onSelect }: { track: Track; queue?: Track[]; index?: number; onChanged?: () => void; staff?: boolean; onEdit?: (t: Track) => void; right?: React.ReactNode; showActions?: boolean; selected?: boolean; onSelect?: (id: string) => void }) {
  const { locale, l, to } = useI18n();
  const { current, isPlaying, togglePlay, playTrack } = usePlayer();
  const plays = useLivePlayCount(track.id, track.play_count || 0);
  const isCurrent = current?.id === track.id;
  const href = to(`/tracks/${track.slug || track.id}`);
  return (
    <div className={cn("group flex items-center gap-3 rounded-2xl border px-3 py-2.5 transition hover:bg-surface2/60", isCurrent ? "border-gold/50 bg-gold/5" : "border-line/70 bg-surface/80", selected && "border-brand ring-1 ring-brand/30")}>
      {onSelect && <input type="checkbox" className="h-4 w-4 shrink-0 accent-[rgb(var(--c-brand))]" checked={!!selected} onChange={() => onSelect(track.id)} aria-label={l("تحديد", "Select")} />}
      <button
        type="button"
        className="relative shrink-0"
        onClick={() => {
          if (isCurrent) togglePlay();
          else playTrack(track, { queue: queue && queue.length ? queue : [track] });
        }}
        aria-label={isCurrent && isPlaying ? l("إيقاف مؤقت", "Pause") : l("تشغيل", "Play")}
      >
        <Cover track={track} className="h-14 w-14" rounded="rounded-xl" iconSize={14} />
        <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/35 text-white opacity-0 transition group-hover:opacity-100">
          {isCurrent && isPlaying ? <Pause size={18} className="fill-current" /> : <Play size={18} className="fill-current" />}
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <Link to={href} className="line-clamp-1 font-semibold text-ink hover:text-brand">
          {track.title}
        </Link>
        <div className="mt-0.5 line-clamp-1 text-xs text-muted">
          {performerLine(track, locale) || l("مؤدٍ غير معروف", "Unknown performer")}
          {track.genre && <> • {locale === "ar" ? track.genre.name_ar : track.genre.name_en || track.genre.name_ar}</>}
          {track.place && <> • {trackPlace(track, locale)}</>}
          {staff && track.version ? <> • v{num(track.version, locale)}</> : null}
        </div>
        {track.recommendation && <p className="mt-1 line-clamp-1 text-[11px] text-gold">{locale === "ar" ? track.recommendation.explanation_ar : track.recommendation.explanation_en}</p>}
      </div>
      <div className="hidden shrink-0 text-end text-[11px] leading-5 text-muted sm:block">
        <div className="ltr">{formatDuration(track.duration_sec, locale)}</div>
        <div>{compactNum(plays, locale)} {l("استماع", "plays")}</div>
      </div>
      {staff && <StatusBadge status={track.status} staff />}
      {right}
      {showActions && (
        <div className="hidden items-center gap-1 md:flex">
          <TrackActions track={track} onChanged={onChanged} compact />
          {staff && onEdit && (
            <button className="btn-icon h-8 w-8" onClick={() => onEdit(track)} aria-label={l("تعديل", "Edit")}>
              <MoreHorizontal size={16} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}


