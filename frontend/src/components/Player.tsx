import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ChevronDown,
  ChevronUp,
  Gauge,
  ListMusic,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Mic2,
  AlertCircle,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { usePlayer, type QueueItem } from "../context/PlayerContext";
import { get, type Track } from "../lib/api";
import { clamp, formatDuration, num } from "../lib/format";
import { Cover, Spinner, Waveform, cn } from "./ui";
import { TrackActions, performerLine } from "./tracks";
import { QuranRefs, formatHadithRefsText } from "./QuranRefs";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

function progressOf(currentTime: number, duration: number, fallbackDuration: number): number {
  const d = duration > 0 ? duration : fallbackDuration;
  if (!d) return 0;
  return clamp(currentTime / d, 0, 1);
}

// ---------------------------------------------------------------------------
// Queue list
// ---------------------------------------------------------------------------
function QueueList({ compact, onClose }: { compact?: boolean; onClose?: () => void }) {
  const { t, l, locale, lf, to } = useI18n();
  const player = usePlayer();
  const { queue, currentIndex, clearQueue, jumpTo, removeFromQueue } = player;
  const upcoming = queue.slice(currentIndex + 1);
  const past = queue.slice(0, currentIndex);
  if (!queue.length) {
    return <p className="rounded-2xl bg-surface2 p-4 text-sm text-muted">{l("قائمة الانتظار فارغة. شغّل تسجيلاً وسنقترح عليك ما يليه.", "Your queue is empty. Play a recording and we will suggest what comes next.")}</p>;
  }
  const renderItem = (it: QueueItem, idx: number, isCurrent = false, isPast = false) => (
    <motion.li key={it.qid} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn("group flex items-center gap-2.5 rounded-2xl border px-2.5 py-2 transition", isCurrent ? "border-gold/60 bg-gold/10" : "border-transparent hover:border-line hover:bg-surface2")}>
      <button type="button" onClick={() => jumpTo(idx)} className="relative shrink-0" aria-label={l("انتقل إلى التسجيل", "Jump to recording")}>
        <Cover track={it} className="h-11 w-11" rounded="rounded-xl" iconSize={11} />
        {isCurrent && (
          <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/40 text-white">
            {player.isPlaying ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current" />}
          </span>
        )}
      </button>
      <button type="button" onClick={() => jumpTo(idx)} className="min-w-0 flex-1 text-start">
        <span className={cn("line-clamp-1 text-sm font-semibold", isCurrent ? "text-gold" : isPast ? "text-muted" : "text-ink")}>{it.title}</span>
        <span className="line-clamp-1 text-[11px] text-muted">
          {performerLine(it, locale) || l("مؤدٍ غير معروف", "Unknown performer")} • {formatDuration(it.duration_sec, locale)}
        </span>
        {it.suggested && it.rec && (
          <span className="mt-1 flex items-start gap-1 text-[10px] leading-4 text-gold">
            <Sparkles size={11} className="mt-0.5 shrink-0" />
            <span className="line-clamp-2">{locale === "ar" ? it.rec.explanation_ar : it.rec.explanation_en}</span>
          </span>
        )}
      </button>
      {it.suggested && !isCurrent && (
        <span className="hidden shrink-0 rounded-full bg-gold/15 px-2 py-0.5 text-[10px] font-bold text-gold sm:inline">{l("مقترح", "Suggested")}</span>
      )}
      <button type="button" onClick={() => removeFromQueue(it.qid)} className="rounded-full p-1.5 text-muted opacity-60 transition hover:bg-danger/10 hover:text-danger group-hover:opacity-100" aria-label={l("إزالة من قائمة الانتظار", "Remove from queue")} title={l("إزالة", "Remove")}>
        <X size={15} />
      </button>
    </motion.li>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-muted">
          {l("قائمة الانتظار", "Queue")} · {num(queue.length, locale)}
        </div>
        <button type="button" onClick={clearQueue} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-muted transition hover:bg-danger/10 hover:text-danger">
          <Trash2 size={13} /> {l("مسح القائمة وإيقاف التشغيل", "Clear & stop")}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pe-1">
        {past.length > 0 && (
          <>
            <div className="mb-1 mt-2 px-1 text-[11px] font-bold text-muted">{l("سبق تشغيلها", "Played")}</div>
            <ul className="space-y-0.5 opacity-70">{past.map((it, i) => renderItem(it, i, false, true))}</ul>
          </>
        )}
        <div className="mb-1 mt-3 px-1 text-[11px] font-bold text-muted">{l("يُشغَّل الآن", "Now playing")}</div>
        <ul>{currentIndex >= 0 && queue[currentIndex] && renderItem(queue[currentIndex], currentIndex, true, false)}</ul>
        <div className="mb-1 mt-3 flex items-center gap-1.5 px-1 text-[11px] font-bold text-muted">
          {l("التالي والمقترح", "Up next & suggested")}
          {upcoming.some((u) => u.suggested) && <Sparkles size={12} className="text-gold" />}
        </div>
        {upcoming.length ? <ul className="space-y-0.5">{upcoming.map((it, j) => renderItem(it, currentIndex + 1 + j))}</ul> : <p className="rounded-2xl bg-surface2 p-3 text-xs leading-5 text-muted">{l("لا يوجد تسجيل تالٍ بعد. ستُضاف الاقتراحات تلقائياً عند توفرها.", "Nothing queued after this yet. Suggestions are added automatically when available.")}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Player bar (collapsed persistent player)
// ---------------------------------------------------------------------------
export function PlayerBar() {
  const { t, l, locale, to } = useI18n();
  const player = usePlayer();
  const { current, isPlaying, currentTime, duration, volume, muted, speed, repeat, shuffle, loading, audioError, expanded } = player;
  const [queueOpen, setQueueOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [visOpen, setVisOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const progress = progressOf(currentTime, duration, Number(current?.duration_sec) || 0);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setSpeedOpen(false);
        setQueueOpen(false);
        setVisOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  // Global keyboard shortcuts (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target.tagName) || target.isContentEditable)) return;
      const cur = player.current;
      if (!cur) return;
      if (e.code === "Space") {
        e.preventDefault();
        player.togglePlay();
      } else if (e.code === "ArrowRight" && document.documentElement.dir !== "rtl") {
        player.skip(10);
      } else if (e.code === "ArrowLeft" && document.documentElement.dir !== "rtl") {
        player.skip(-10);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player]);

  if (!current) return null;
  const RepeatIcon = repeat === "one" ? Repeat1 : Repeat;
  const repeatTitle = repeat === "off" ? l("التكرار: متوقف", "Repeat: off") : repeat === "all" ? l("تكرار الكل", "Repeat all") : l("تكرار الواحد", "Repeat one");

  return (
    <div ref={wrapRef} className="fixed inset-x-0 bottom-0 z-[100]">
      {/* Queue popover */}
      <AnimatePresence>
        {queueOpen && !expanded && (
          <motion.div initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.98 }} transition={{ duration: 0.18 }} className="panel absolute bottom-[calc(100%+10px)] end-3 z-[110] flex max-h-[min(68vh,560px)] w-[min(440px,94vw)] flex-col p-4 shadow-lift">
            <QueueList compact />
          </motion.div>
        )}
      </AnimatePresence>
      {/* Mobile thin progress */}
      <div className="h-1 w-full bg-line sm:hidden" dir="ltr">
        <div className="h-full bg-gold transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
      </div>
      <div className="border-t border-line bg-surface/95 shadow-[0_-12px_40px_-24px_rgba(0,0,0,0.45)] backdrop-blur-xl">
        <div className="container-page flex items-center gap-3 py-2.5 sm:py-3">
          {/* Track info */}
          <div className="flex min-w-0 flex-1 items-center gap-3 sm:w-[28%] sm:flex-none">
            <button type="button" onClick={() => player.setExpanded(true)} className="relative shrink-0" aria-label={t("expanded_player")}>
              <Cover track={current} className="h-12 w-12 sm:h-14 sm:w-14" rounded="rounded-xl" iconSize={14} />
              {loading && (
                <span className="absolute inset-0 grid place-items-center rounded-xl bg-black/45 text-white">
                  <Loader2 size={18} className="animate-spin" />
                </span>
              )}
            </button>
            <div className="min-w-0 flex-1">
              <Link to={to(`/tracks/${current.slug || current.id}`)} className="line-clamp-1 text-sm font-bold text-ink transition hover:text-brand">
                {current.title}
              </Link>
              <div className="line-clamp-1 text-xs text-muted">{performerLine(current, locale)}</div>
              {audioError && <div className="mt-0.5 flex items-center gap-1 text-[11px] text-danger"><AlertCircle size={12} />{l("تعذر تشغيل الملف", "Playback error")}</div>}
            </div>
          </div>

          {/* Center controls */}
          <div className="hidden min-w-0 flex-1 flex-col items-center gap-1.5 sm:flex">
            <div className="flex items-center gap-1.5" dir="ltr">
              <button type="button" onClick={player.toggleShuffle} className={cn("btn-icon h-9 w-9 border-transparent bg-transparent", shuffle && "text-gold")} title={t("shuffle")} aria-label={t("shuffle")} aria-pressed={shuffle}>
                <Shuffle size={16} />
              </button>
              <button type="button" onClick={player.prev} className="btn-icon h-9 w-9 border-transparent bg-transparent" title={l("السابق", "Previous")} aria-label={l("السابق", "Previous")}>
                <SkipBack size={19} className="fill-current" />
              </button>
              <button type="button" onClick={() => player.skip(-10)} className="btn-icon h-9 w-9 border-transparent bg-transparent" title={l("رجوع ١٠ ثوانٍ", "Back 10 seconds")} aria-label={l("رجوع ١٠ ثوانٍ", "Back 10 seconds")}>
                <RotateCcw size={17} />
              </button>
              <button type="button" onClick={player.togglePlay} className="grid h-11 w-11 place-items-center rounded-full bg-gold text-[#1b1407] shadow-soft transition hover:scale-105 active:scale-95" aria-label={isPlaying ? t("pause") : t("play")} title={isPlaying ? t("pause") : t("play")}>
                {loading ? <Loader2 size={20} className="animate-spin" /> : isPlaying ? <Pause size={20} className="fill-current" /> : <Play size={20} className="fill-current ms-0.5" />}
              </button>
              <button type="button" onClick={() => player.skip(10)} className="btn-icon h-9 w-9 border-transparent bg-transparent" title={l("تقدّم ١٠ ثوانٍ", "Forward 10 seconds")} aria-label={l("تقدّم ١٠ ثوانٍ", "Forward 10 seconds")}>
                <RotateCw size={17} />
              </button>
              <button type="button" onClick={player.next} className="btn-icon h-9 w-9 border-transparent bg-transparent" title={l("التالي", "Next")} aria-label={l("التالي", "Next")}>
                <SkipForward size={19} className="fill-current" />
              </button>
              <button type="button" onClick={player.cycleRepeat} className={cn("btn-icon relative h-9 w-9 border-transparent bg-transparent", repeat !== "off" && "text-gold")} title={repeatTitle} aria-label={repeatTitle}>
                <RepeatIcon size={16} />
                {repeat === "one" && <span className="absolute -end-0.5 -top-0.5 text-[9px] font-extrabold">1</span>}
              </button>
            </div>
            <div className="flex w-full max-w-xl items-center gap-2" dir="ltr">
              <span className="w-11 shrink-0 text-end text-[11px] tabular-nums text-muted">{formatDuration(currentTime, locale)}</span>
              <div className="min-w-0 flex-1">
                <Waveform trackId={current.id} url={current.waveform_url || undefined} progress={progress} height={26} bars={54} onSeek={(r) => player.seek(r * (duration || current.duration_sec || 0))} activeClass="bg-gold" inactiveClass="bg-line" />
              </div>
              <span className="w-11 shrink-0 text-[11px] tabular-nums text-muted">{formatDuration(duration || current.duration_sec || 0, locale)}</span>
            </div>
          </div>

          {/* Right controls */}
          <div className="flex shrink-0 items-center gap-1 sm:w-[28%] sm:justify-end">
            <button type="button" onClick={player.togglePlay} className="grid h-10 w-10 place-items-center rounded-full bg-gold text-[#1b1407] sm:hidden" aria-label={isPlaying ? t("pause") : t("play")}>
              {isPlaying ? <Pause size={18} className="fill-current" /> : <Play size={18} className="fill-current ms-0.5" />}
            </button>
            <button type="button" onClick={player.next} className="btn-icon h-9 w-9 border-transparent bg-transparent sm:hidden" aria-label={l("التالي", "Next")}>
              <SkipForward size={18} className="fill-current" />
            </button>
            <div className="relative hidden sm:block">
              <button type="button" onClick={() => { setSpeedOpen((v) => !v); setVisOpen(false); }} className="btn-icon h-9 w-9 border-transparent bg-transparent text-xs font-bold" title={t("speed")} aria-label={t("speed")}>
                <span dir="ltr">{speed === 1 ? "1×" : `${num(speed, locale)}×`}</span>
              </button>
              <AnimatePresence>
                {speedOpen && (
                  <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} className="panel absolute bottom-[calc(100%+8px)] end-0 z-[120] w-24 p-1.5">
                    {SPEEDS.map((s) => (
                      <button key={s} type="button" onClick={() => { player.setSpeed(s, true); setSpeedOpen(false); }} className={cn("flex w-full items-center justify-center rounded-xl px-2 py-1.5 text-sm font-semibold transition hover:bg-surface2", Math.abs(speed - s) < 0.01 ? "bg-gold/15 text-gold" : "")} dir="ltr">
                        {s}×
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <div className="hidden items-center gap-1.5 md:flex">
              <button type="button" onClick={player.toggleMute} className="btn-icon h-9 w-9 border-transparent bg-transparent" title={muted ? t("unmute") : t("mute")} aria-label={muted ? t("unmute") : t("mute")}>
                {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
              </button>
              <input type="range" min={0} max={1} step={0.01} value={muted ? 0 : volume} onChange={(e) => player.setVolume(Number(e.target.value))} className="range-thin w-20" aria-label={t("volume")} dir="ltr" />
            </div>
            <button type="button" onClick={() => { setQueueOpen((v) => !v); setSpeedOpen(false); setVisOpen(false); }} className={cn("btn-icon h-9 w-9 border-transparent bg-transparent relative", queueOpen && "text-gold")} title={t("queue")} aria-label={t("queue")}>
              <ListMusic size={18} />
              <span className="absolute -end-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[9px] font-bold text-white dark:text-[#041817]">{num(player.queue.length, locale)}</span>
            </button>
            <button type="button" onClick={() => { player.setExpanded(true); setQueueOpen(false); }} className="btn-icon h-9 w-9 border-transparent bg-transparent" title={t("expand")} aria-label={t("expand")}>
              <ChevronUp size={19} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lyrics panel
// ---------------------------------------------------------------------------
export function LyricsPanel({ track, heightClass = "max-h-[46vh]" }: { track: Track | null; heightClass?: string }) {
  const { t, l, locale, lf } = useI18n();
  const player = usePlayer();
  const [lyrics, setLyrics] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!track) {
      setLyrics(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setFailed(false);
    get(`/api/tracks/${track.id}/lyrics`)
      .then((d) => {
        if (alive) setLyrics(d.lyrics || null);
      })
      .catch(() => {
        if (alive) {
          setLyrics(null);
          setFailed(true);
        }
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [track?.id]);

  const segments = useMemo(() => (lyrics?.segments || []) as any[], [lyrics]);
  const ms = player.currentTime * 1000;
  const activeIdx = useMemo(() => {
    let active = -1;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      if (ms >= s.start_ms) active = i;
      else break;
    }
    if (active >= 0 && segments[active].end_ms && ms > segments[active].end_ms + 400) {
      // Between segments: keep the most recent line highlighted softly until the next starts.
    }
    return active;
  }, [segments, ms]);

  useEffect(() => {
    const el = activeIdx >= 0 ? lineRefs.current[activeIdx] : null;
    const box = containerRef.current;
    if (!el || !box) return;
    const top = el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? "auto" : "smooth" });
  }, [activeIdx, reduceMotion]);

  if (!track) return null;
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-sm text-muted">
        <Spinner />
        {t("loading")}
      </div>
    );
  }
  if (failed) return <p className="rounded-2xl bg-surface2 p-4 text-sm text-muted">{l("تعذر تحميل الكلمات.", "Could not load the lyrics.")}</p>;
  if (!segments.length) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
        <Mic2 size={22} className="text-gold" />
        {t("no_lyrics")}
      </div>
    );
  }
  return (
    <div ref={containerRef} className={cn("lyrics-scroll relative overflow-y-auto px-1 py-8", heightClass)}>
      <div className="space-y-2.5">
        {segments.map((seg, i) => {
          const active = i === activeIdx;
          const past = i < activeIdx;
          return (
            <button
              key={seg.id || i}
              ref={(el) => {
                lineRefs.current[i] = el;
              }}
              type="button"
              onClick={() => {
                if (player.current?.id === track.id) player.seek(seg.start_ms / 1000);
                else player.playTrack(track, { queue: [track], startAt: seg.start_ms / 1000 });
              }}
              className={cn("block w-full rounded-2xl px-4 py-2.5 text-start leading-[2.1] transition", active ? "bg-gold/10 text-gold" : past ? "text-muted/70 hover:text-ink" : "text-ink/90 hover:bg-surface2", seg.surah ? "font-quran text-[26px] leading-[2.25]" : "text-[17px] font-medium")}
              title={l("اضغط للانتقال إلى هذا الموضع", "Click to seek here")}
            >
              <span>{seg.text}</span>
              {seg.surah && seg.ayah ? (
                <span className={cn("mx-2 inline-flex translate-y-[-2px] items-center gap-1 rounded-full border px-2 py-0.5 font-sans text-[11px] font-semibold", active ? "border-gold/50 text-gold" : "border-line text-muted")}>
                  {l("آية", "Ayah")} {num(seg.ayah, locale)}
                </span>
              ) : null}
              {seg.hadith_number ? <span className="mx-2 inline-flex translate-y-[-2px] items-center rounded-full border border-line px-2 py-0.5 font-sans text-[11px] text-muted">{l("حديث", "Hadith")} {num(seg.hadith_number, locale)}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Expanded full-screen player
// ---------------------------------------------------------------------------
export function ExpandedPlayer() {
  const { t, l, locale, to } = useI18n();
  const player = usePlayer();
  const { current, isPlaying, currentTime, duration, volume, muted, speed, repeat, shuffle, expanded, loading, audioError, queue, currentIndex } = player;
  const [tab, setTab] = useState<"lyrics" | "queue" | "info">("lyrics");
  const [speedOpen, setSpeedOpen] = useState(false);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!expanded) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") player.setExpanded(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [expanded, player]);

  useEffect(() => {
    if (expanded && current) setTab("lyrics");
  }, [current?.id, expanded]);

  if (!current) return null;
  const dur = duration > 0 ? duration : Number(current.duration_sec) || 0;
  const progress = progressOf(currentTime, dur, 0);
  const RepeatIcon = repeat === "one" ? Repeat1 : Repeat;
  const upcomingCount = Math.max(0, queue.length - currentIndex - 1);

  return (
    <AnimatePresence>
      {expanded && (
        <motion.div
          key="expanded-player"
          initial={{ y: "100%", opacity: 0.6 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: "100%", opacity: 0.6 }}
          transition={reduceMotion ? { duration: 0.01 } : { type: "spring", stiffness: 280, damping: 32 }}
          className="fixed inset-0 z-[150] flex flex-col overflow-hidden bg-bg text-ink"
          role="dialog"
          aria-modal="true"
          aria-label={t("expanded_player")}
        >
          {/* Ambient backdrop */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <div className="absolute -top-32 start-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-brand/20 blur-[120px]" />
            <div className="absolute -bottom-40 end-0 h-[420px] w-[520px] rounded-full bg-gold/15 blur-[110px]" />
            <div className="pattern-stars absolute inset-0 opacity-40" />
            <div className="absolute inset-0 bg-gradient-to-b from-bg/50 via-bg/80 to-bg" />
          </div>

          <div className="relative z-10 flex items-center justify-between gap-3 border-b border-line/60 px-4 py-3 sm:px-7">
            <button type="button" onClick={() => player.setExpanded(false)} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-4 py-2 text-sm font-semibold backdrop-blur transition hover:bg-surface2" aria-label={t("collapse")}>
              <ChevronDown size={18} /> {t("collapse")}
            </button>
            <div className="hidden items-center gap-2 text-xs font-semibold text-muted sm:flex">
              <span className="h-2 w-2 animate-pulse rounded-full bg-gold" />
              {t("expanded_player")}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setTab("queue")} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-4 py-2 text-sm font-semibold backdrop-blur transition hover:bg-surface2">
                <ListMusic size={16} /> {t("queue")} <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11px] text-brand">{num(queue.length, locale)}</span>
              </button>
            </div>
          </div>

          <div className="relative z-10 min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto grid w-full max-w-[1260px] gap-7 px-4 py-6 sm:px-7 lg:grid-cols-[minmax(0,1fr)_minmax(360px,460px)] lg:gap-10 lg:py-9">
              {/* Left: art + info + transport */}
              <div className="flex min-w-0 flex-col items-center">
                <motion.div layout className="relative w-full max-w-[340px]">
                  <div className="absolute -inset-5 rounded-[2.4rem] bg-gradient-to-br from-gold/30 via-brand/20 to-transparent blur-2xl" />
                  <Cover track={current} className="relative w-full shadow-[0_40px_80px_-30px_rgba(0,0,0,0.7)] ring-1 ring-gold/30" rounded="rounded-[2rem]" iconSize={64} />
                  {loading && (
                    <div className="absolute inset-0 grid place-items-center rounded-[2rem] bg-black/30 text-white backdrop-blur-[2px]">
                      <Loader2 size={42} className="animate-spin" />
                    </div>
                  )}
                </motion.div>

                <div className="mt-6 w-full max-w-[560px] text-center">
                  <h1 className="font-display text-2xl font-bold leading-tight sm:text-[30px]">{current.title}</h1>
                  <div className="mt-2 text-sm text-muted">
                    {(current.performers || []).length
                      ? current.performers.map((p, i) => (
                          <React.Fragment key={p.id}>
                            {i > 0 && <span className="mx-1.5 text-line">•</span>}
                            <Link to={to(`/performers/${p.id}`)} onClick={() => player.setExpanded(false)} className="font-semibold text-ink/85 transition hover:text-brand">
                              {locale === "ar" ? p.name_ar : p.name_en || p.name_ar}
                            </Link>
                          </React.Fragment>
                        ))
                      : l("مؤدٍ غير معروف", "Unknown performer")}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                    {current.genre && <span className="rounded-full bg-surface2 px-2.5 py-1 font-semibold text-ink/80">{locale === "ar" ? current.genre.name_ar : current.genre.name_en || current.genre.name_ar}</span>}
                    {current.place && <span className="rounded-full bg-surface2 px-2.5 py-1 text-muted">{locale === "ar" ? current.place.display_ar : current.place.display_en}</span>}
                    {current.maqamat?.map((m) => (
                      <span key={m} className="rounded-full bg-gold/15 px-2.5 py-1 font-semibold text-gold">
                        {m}
                      </span>
                    ))}
                    {current.has_lyrics && <span className="rounded-full bg-brand/15 px-2.5 py-1 font-semibold text-brand">{l("كلمات متزامنة", "Synced lyrics")}</span>}
                  </div>
                </div>

                {/* Transport */}
                <div className="mt-6 w-full max-w-[580px]">
                  {audioError && (
                    <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-danger/40 bg-danger/10 px-4 py-2.5 text-sm text-danger">
                      <span className="flex items-center gap-2"><AlertCircle size={16} /> {l("تعذر تشغيل هذا التسجيل الآن. تحقق من اتصالك أو أعد المحاولة.", "This recording could not be played. Check your connection or try again.")}</span>
                      <button className="font-semibold underline" onClick={() => player.playTrack(current, { startAt: currentTime })}>{t("retry")}</button>
                    </div>
                  )}
                  <div dir="ltr">
                    <Waveform trackId={current.id} url={current.waveform_url || undefined} progress={progress} height={56} bars={86} onSeek={(r) => player.seek(r * dur)} activeClass="bg-gold" inactiveClass="bg-line" />
                    <div className="mt-1.5 flex items-center justify-between text-xs tabular-nums text-muted">
                      <span>{formatDuration(currentTime, locale)}</span>
                      <span>{formatDuration(dur, locale)}</span>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-center gap-2 sm:gap-3" dir="ltr">
                    <button type="button" onClick={player.toggleShuffle} className={cn("btn-icon", shuffle && "border-gold/60 text-gold")} title={t("shuffle")} aria-label={t("shuffle")}>
                      <Shuffle size={18} />
                    </button>
                    <button type="button" onClick={player.prev} className="btn-icon h-11 w-11" title={l("السابق", "Previous")} aria-label={l("السابق", "Previous")}>
                      <SkipBack size={21} className="fill-current" />
                    </button>
                    <button type="button" onClick={() => player.skip(-10)} className="btn-icon h-11 w-11" title={l("رجوع ١٠ ثوانٍ", "Back 10 seconds")} aria-label={l("رجوع ١٠ ثوانٍ", "Back 10 seconds")}>
                      <RotateCcw size={19} />
                    </button>
                    <button type="button" onClick={player.togglePlay} className="grid h-16 w-16 place-items-center rounded-full bg-gold text-[#1b1407] shadow-lift transition hover:scale-105 active:scale-95" aria-label={isPlaying ? t("pause") : t("play")}>
                      {loading ? <Loader2 size={26} className="animate-spin" /> : isPlaying ? <Pause size={26} className="fill-current" /> : <Play size={26} className="fill-current ms-1" />}
                    </button>
                    <button type="button" onClick={() => player.skip(10)} className="btn-icon h-11 w-11" title={l("تقدّم ١٠ ثوانٍ", "Forward 10 seconds")} aria-label={l("تقدّم ١٠ ثوانٍ", "Forward 10 seconds")}>
                      <RotateCw size={19} />
                    </button>
                    <button type="button" onClick={player.next} className="btn-icon h-11 w-11" title={l("التالي", "Next")} aria-label={l("التالي", "Next")}>
                      <SkipForward size={21} className="fill-current" />
                    </button>
                    <button type="button" onClick={player.cycleRepeat} className={cn("btn-icon relative", repeat !== "off" && "border-gold/60 text-gold")} title={t("repeat")} aria-label={t("repeat")}>
                      <RepeatIcon size={18} />
                      {repeat === "one" && <span className="absolute -end-0.5 -top-0.5 text-[9px] font-extrabold">1</span>}
                    </button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <div className="relative">
                      <button type="button" onClick={() => setSpeedOpen((v) => !v)} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold transition hover:bg-surface2">
                        <Gauge size={14} /> <span dir="ltr">{speed === 1 ? "1×" : `${speed}×`}</span>
                      </button>
                      <AnimatePresence>
                        {speedOpen && (
                          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} className="panel absolute bottom-[calc(100%+8px)] start-1/2 z-20 flex -translate-x-1/2 gap-1 p-1.5" dir="ltr">
                            {SPEEDS.map((s) => (
                              <button key={s} type="button" onClick={() => { player.setSpeed(s, true); setSpeedOpen(false); }} className={cn("rounded-xl px-2 py-1.5 text-xs font-bold transition hover:bg-surface2", Math.abs(speed - s) < 0.01 ? "bg-gold/15 text-gold" : "")}>
                                {s}×
                              </button>
                            ))}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5" dir="ltr">
                      <button type="button" onClick={player.toggleMute} className="text-muted transition hover:text-ink" aria-label={muted ? t("unmute") : t("mute")}>
                        {muted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                      </button>
                      <input type="range" min={0} max={1} step={0.01} value={muted ? 0 : volume} onChange={(e) => player.setVolume(Number(e.target.value))} className="range-thin w-24" aria-label={t("volume")} />
                    </div>
                    <TrackActions track={current} compact className="rounded-full border border-line bg-surface px-1.5 py-1" />
                  </div>
                </div>
              </div>

              {/* Right: lyrics / queue / info */}
              <div className="flex min-h-[420px] min-w-0 flex-col panel p-4 sm:p-5 lg:min-h-0 lg:max-h-[calc(100vh-150px)]">
                <div className="mb-3 flex gap-1 rounded-2xl bg-surface2/70 p-1">
                  {([
                    ["lyrics", l("الكلمات", "Lyrics"), Mic2],
                    ["queue", `${t("queue")} (${num(upcomingCount, locale)})`, ListMusic],
                    ["info", l("عن التسجيل", "About"), Sparkles],
                  ] as const).map(([id, label, Icon]) => (
                    <button key={id} type="button" onClick={() => setTab(id as any)} className={cn("flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-bold transition sm:text-sm", tab === id ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink")}>
                      <Icon size={15} /> {label}
                    </button>
                  ))}
                </div>
                {tab === "lyrics" && (
                  <div className="min-h-0 flex-1">
                    <LyricsPanel track={current} heightClass="max-h-[420px] lg:max-h-[calc(100vh-260px)]" />
                  </div>
                )}
                {tab === "queue" && (
                  <div className="flex min-h-0 flex-1 flex-col">
                    <QueueList compact />
                  </div>
                )}
                {tab === "info" && (
                  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pe-1 text-sm">
                    <div className="rounded-2xl bg-surface2/60 p-3.5">
                      <div className="text-xs font-bold text-muted">{l("التصنيف", "Type")}</div>
                      <div className="mt-1 leading-7">{current.genre ? (locale === "ar" ? current.genre.name_ar : current.genre.name_en || current.genre.name_ar) : "—"}</div>
                    </div>
                    {(current.quran_refs?.length || current.hadith_refs?.length || current.subtitle_ref) && (
                      <div className="rounded-2xl bg-surface2/60 p-3.5">
                        <div className="text-xs font-bold text-muted">{current.audio_type?.id === "recitations" ? l("السور والآيات", "Surahs & ayahs") : current.audio_type?.id === "hadith" ? l("الفصول والأحاديث", "Chapters & hadiths") : l("العنوان الفرعي / المرجع", "Subtitle / reference")}</div>
                        <div className="mt-1.5 leading-7">
                          {current.quran_refs?.length ? (
                            <QuranRefs refs={current.quran_refs} />
                          ) : current.hadith_refs?.length ? (
                            <span className="flex flex-wrap gap-1.5">
                              {formatHadithRefsText(current.hadith_refs, locale).map((text, i) => (
                                <span key={i} className="rounded-full border border-gold/30 bg-gold/10 px-2.5 py-1 text-xs font-semibold leading-5 text-gold">{text}</span>
                              ))}
                            </span>
                          ) : (
                            current.subtitle_ref
                          )}
                        </div>
                      </div>
                    )}
                    {current.riwaya_or_conductor && (
                      <div className="rounded-2xl bg-surface2/60 p-3.5">
                        <div className="text-xs font-bold text-muted">{current.audio_type?.id === "recitations" ? l("الرواية", "Riwaya") : current.audio_type?.id === "hadith" ? l("كتاب الحديث", "Hadith book") : l("المرجع", "Reference")}</div>
                        <div className="mt-1">{current.riwaya_or_conductor}</div>
                      </div>
                    )}
                    {current.place && (
                      <div className="rounded-2xl bg-surface2/60 p-3.5">
                        <div className="text-xs font-bold text-muted">{l("مكان التسجيل", "Recording place")}</div>
                        <div className="mt-1">{locale === "ar" ? current.place.display_ar : current.place.display_en}</div>
                      </div>
                    )}
                    <Link to={to(`/tracks/${current.slug || current.id}`)} onClick={() => player.setExpanded(false)} className="btn-secondary w-full">
                      {l("صفحة التسجيل الكاملة", "Open full recording page")}
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
