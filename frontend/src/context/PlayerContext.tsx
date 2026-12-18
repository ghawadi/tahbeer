import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { get, patch, type Track } from "../lib/api";
import { clamp } from "../lib/format";
import { useAuth } from "./AppContexts";

export type QueueItem = Track & {
  qid: string;
  suggested?: boolean;
  rec?: { source: string; explanation_ar: string; explanation_en: string; score?: number };
};

export type RepeatMode = "off" | "all" | "one";

type PlayOptions = {
  queue?: Track[];
  startAt?: number;
  autoplay?: boolean;
};

type PlayerValue = {
  current: Track | null;
  queue: QueueItem[];
  currentIndex: number;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  speed: number;
  repeat: RepeatMode;
  shuffle: boolean;
  expanded: boolean;
  loading: boolean;
  audioError: string | null;
  playTrack: (track: Track, opts?: PlayOptions) => void;
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  skip: (delta: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setSpeed: (v: number, remote?: boolean) => void;
  cycleRepeat: () => void;
  setRepeat: (mode: RepeatMode) => void;
  toggleShuffle: () => void;
  addToQueue: (track: Track, opts?: { playNext?: boolean; suggested?: boolean; rec?: any }) => void;
  removeFromQueue: (qid: string) => void;
  clearQueue: () => void;
  jumpTo: (index: number) => void;
  playAt: (track: Track, startAtMs: number, queue?: Track[]) => void;
  setExpanded: (v: boolean) => void;
};

const PlayerContext = createContext<PlayerValue | null>(null);

let qidCounter = 1;
function makeQid(trackId: string) {
  return `${trackId}-${qidCounter++}`;
}

function toQueue(tracks: Track[], suggested = false): QueueItem[] {
  const seen = new Set<string>();
  const out: QueueItem[] = [];
  for (const t of tracks) {
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push({ ...t, qid: makeQid(t.id), suggested, rec: t.recommendation });
  }
  return out;
}

function newSessionId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().replace(/-/g, "");
  } catch {
    /* ignore */
  }
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const [current, setCurrent] = useState<Track | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolumeState] = useState<number>(() => {
    try {
      const raw = localStorage.getItem("tb-volume");
      if (raw === null) return 0.85;
      const v = Number(raw);
      return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.85;
    } catch {
      return 0.85;
    }
  });
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem("tb-muted") === "1";
    } catch {
      return false;
    }
  });
  const [speed, setSpeedState] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("tb-speed"));
      return Number.isFinite(v) && v >= 0.5 && v <= 2 ? v : 1;
    } catch {
      return 1;
    }
  });
  const [repeat, setRepeatState] = useState<RepeatMode>("off");
  const [shuffle, setShuffle] = useState(false);
  const [expanded, setExpandedState] = useState(false);
  const [loading, setLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const queueRef = useRef<QueueItem[]>([]);
  const indexRef = useRef(0);
  const currentRef = useRef<Track | null>(null);
  const playingRef = useRef(false);
  const repeatRef = useRef<RepeatMode>("off");
  const shuffleRef = useRef(false);
  const speedRef = useRef(speed);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const pendingStartRef = useRef(0);
  const fallbackTriedRef = useRef(false);
  const pendingDeltaRef = useRef(0);
  const lastTickRef = useRef(0);
  const sessionRef = useRef<{ id: string; trackId: string } | null>(null);
  const fetchingSuggestionsRef = useRef(false);
  const endedBusyRef = useRef(false);
  const lastPosUpdateRef = useRef(0);

  queueRef.current = queue;
  indexRef.current = currentIndex;
  currentRef.current = current;
  playingRef.current = isPlaying;
  repeatRef.current = repeat;
  shuffleRef.current = shuffle;
  speedRef.current = speed;

  const getAudio = useCallback((): HTMLAudioElement => {
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = "auto";
      a.style.position = "fixed";
      a.style.width = "0";
      a.style.height = "0";
      a.style.opacity = "0";
      a.style.pointerEvents = "none";
      a.setAttribute("aria-hidden", "true");
      a.dataset.tahbeerPlayer = "true";
      audioRef.current = a;
      if (typeof document !== "undefined" && document.body && !document.body.contains(a)) document.body.appendChild(a);
    }
    return audioRef.current;
  }, []);

  // Sync audio element volume / mute / speed.
  useEffect(() => {
    const a = getAudio();
    a.volume = clamp(volume, 0, 1);
    try {
      localStorage.setItem("tb-volume", String(volume));
    } catch {
      /* ignore */
    }
  }, [volume, getAudio]);
  useEffect(() => {
    const a = getAudio();
    a.muted = muted;
    try {
      localStorage.setItem("tb-muted", muted ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [muted, getAudio]);
  useEffect(() => {
    const a = getAudio();
    a.playbackRate = speed;
    a.defaultPlaybackRate = speed;
    try {
      localStorage.setItem("tb-speed", String(speed));
    } catch {
      /* ignore */
    }
  }, [speed, getAudio]);

  // Apply account playback speed preference when a signed-in user is available.
  const lastUserRef = useRef<string | null>(null);
  useEffect(() => {
    const u = auth.user;
    if (u && u.id !== lastUserRef.current) {
      lastUserRef.current = u.id;
      if (typeof u.playback_speed === "number" && u.playback_speed >= 0.5 && u.playback_speed <= 2) {
        setSpeedState(u.playback_speed);
      }
    }
    if (!u) lastUserRef.current = null;
  }, [auth.user]);

  const flushTelemetry = useCallback((force = false) => {
    const session = sessionRef.current;
    const pending = pendingDeltaRef.current;
    if (!session || pending <= 0.05) return;
    if (!force && pending < 5) return;
    pendingDeltaRef.current = 0;
    const a = audioRef.current;
    if (!a) return;
    const payload = {
      track_id: session.trackId,
      session_id: session.id,
      position: Math.max(0, a.currentTime || 0),
      delta_seconds: Math.min(120, Math.round(pending * 1000) / 1000),
      duration: Number.isFinite(a.duration) && a.duration > 0 ? a.duration : duration || 0,
      completed: a.ended,
    };
    try {
      fetch("/api/telemetry/listen", {
        method: "POST",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && d.counted_now && d.play_count) {
            window.dispatchEvent(new CustomEvent("tb-play-count", { detail: { trackId: session.trackId, play_count: d.play_count } }));
          }
        })
        .catch(() => undefined);
    } catch {
      /* ignore */
    }
  }, [duration]);

  const beginSession = useCallback((trackId: string) => {
    pendingDeltaRef.current = 0;
    lastTickRef.current = 0;
    sessionRef.current = { id: newSessionId(), trackId };
  }, []);

  const updateMediaSession = useCallback((track: Track | null) => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      if (!track) {
        ms.metadata = null;
        ms.playbackState = "none";
        return;
      }
      const artwork: MediaImage[] = [];
      if (track.artwork_url) {
        const src = new URL(track.artwork_url, window.location.origin).href;
        artwork.push({ src, sizes: "512x512" });
      }
      const artist = (track.performers || []).map((p) => (document.documentElement.lang === "en" ? p.name_en || p.name_ar : p.name_ar)).join("، ");
      ms.metadata = new MediaMetadata({
        title: track.title,
        artist,
        album: track.subtitle_ref || track.genre?.name_ar || "تحبير",
        artwork,
      });
    } catch {
      /* ignore */
    }
  }, []);

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        /* ignore */
      }
      hlsRef.current = null;
    }
  }, []);

  const startPlayback = useCallback(() => {
    const a = getAudio();
    const p = a.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        // Autoplay may be blocked if triggered outside a user gesture.
        setIsPlaying(false);
      });
    }
  }, [getAudio]);

  const loadProgressive = useCallback(
    (track: Track, startAtSec: number, autoplay: boolean) => {
      const a = getAudio();
      destroyHls();
      const url = track.stream_url || `/api/media/stream/${track.id}`;
      a.src = url;
      a.load();
      pendingStartRef.current = startAtSec;
      if (startAtSec > 0) {
        try {
          a.currentTime = startAtSec;
        } catch {
          /* set on loadedmetadata */
        }
      }
      setLoading(false);
      if (autoplay) startPlayback();
    },
    [getAudio, destroyHls, startPlayback]
  );

  const loadTrack = useCallback(
    (track: Track, startAtSec = 0, autoplay = true) => {
      const a = getAudio();
      flushTelemetry(true);
      destroyHls();
      setAudioError(null);
      setCurrent(track);
      currentRef.current = track;
      setCurrentTime(startAtSec);
      setBuffered(0);
      const initialDuration = Number(track.duration_sec) > 0 ? Number(track.duration_sec) : 0;
      setDuration(initialDuration);
      setLoading(true);
      pendingStartRef.current = startAtSec;
      fallbackTriedRef.current = false;
      beginSession(track.id);
      updateMediaSession(track);
      try {
        a.pause();
      } catch {
        /* ignore */
      }
      a.removeAttribute("src");
      try {
        a.load();
      } catch {
        /* ignore */
      }
      const hlsUrl = track.hls_url || `/api/media/hls/${track.id}/master.m3u8`;
      const hasStream = !!track.stream_url;

      const useProgressiveFallback = () => {
        if (fallbackTriedRef.current) {
          setLoading(false);
          setAudioError("media_error");
          return;
        }
        fallbackTriedRef.current = true;
        loadProgressive(track, startAtSec, autoplay);
      };

      if (Hls.isSupported()) {
        if (!track.hls_url && !hasStream) {
          setLoading(false);
          setAudioError("media_unavailable");
          return;
        }
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          startPosition: startAtSec > 0 ? startAtSec : -1,
          manifestLoadingTimeOut: 15000,
          levelLoadingTimeOut: 15000,
          fragLoadingTimeOut: 25000,
        });
        hlsRef.current = hls;
        let mediaRecovered = false;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          setLoading(false);
          if (startAtSec > 0) {
            try {
              a.currentTime = startAtSec;
            } catch {
              /* ignore */
            }
          }
          if (autoplay) startPlayback();
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
            mediaRecovered = true;
            try {
              hls.recoverMediaError();
              return;
            } catch {
              /* fall through */
            }
          }
          if (hasStream) {
            useProgressiveFallback();
          } else {
            destroyHls();
            setLoading(false);
            setAudioError("media_error");
          }
        });
        hls.loadSource(track.hls_url || hlsUrl);
        hls.attachMedia(a);
      } else if (a.canPlayType("application/vnd.apple.mpegurl") && (track.hls_url || !hasStream)) {
        a.src = hlsUrl;
        a.load();
        setLoading(false);
        if (startAtSec > 0) {
          try {
            a.currentTime = startAtSec;
          } catch {
            /* ignore */
          }
        }
        if (autoplay) startPlayback();
      } else if (hasStream) {
        loadProgressive(track, startAtSec, autoplay);
      } else {
        setLoading(false);
        setAudioError("media_unavailable");
      }
    },
    [getAudio, flushTelemetry, destroyHls, beginSession, updateMediaSession, loadProgressive, startPlayback]
  );

  const ensureSuggestions = useCallback(async () => {
    if (fetchingSuggestionsRef.current) return;
    const q = queueRef.current;
    const idx = indexRef.current;
    if (!currentRef.current) return;
    const upcoming = q.length - 1 - idx;
    if (upcoming >= 2) return;
    fetchingSuggestionsRef.current = true;
    try {
      const exclude = q.map((i) => i.id).join(",");
      const d = await get<{ items: Track[] }>(`/api/recommendations/next?exclude=${encodeURIComponent(exclude)}&limit=4`);
      const latest = queueRef.current;
      // If the queue was cleared or replaced while fetching, do not append.
      if (!currentRef.current || latest !== q) return;
      const have = new Set(latest.map((i) => i.id));
      const items = (d.items || []).filter((t) => t && !have.has(t.id));
      const toAdd = items.slice(0, Math.max(2, 3 - Math.max(0, upcoming))).map<QueueItem>((t) => ({ ...t, qid: makeQid(t.id), suggested: true, rec: t.recommendation }));
      if (toAdd.length) {
        const next = [...latest, ...toAdd];
        queueRef.current = next;
        setQueue(next);
      }
    } catch {
      /* recommendations are best-effort */
    } finally {
      fetchingSuggestionsRef.current = false;
    }
  }, []);

  const loadIndex = useCallback(
    (index: number, opts: { startAt?: number; autoplay?: boolean; fromQueue?: QueueItem[] } = {}) => {
      const q = opts.fromQueue || queueRef.current;
      if (!q.length) return;
      const i = ((index % q.length) + q.length) % q.length;
      indexRef.current = i;
      setCurrentIndex(i);
      loadTrack(q[i], opts.startAt || 0, opts.autoplay !== false);
    },
    [loadTrack]
  );

  const advance = useCallback(
    (dir: 1 | -1, manual = false) => {
      const q = queueRef.current;
      if (!q.length) return;
      const n = q.length;
      const idx = indexRef.current;
      if (shuffleRef.current && n > 1) {
        let pick = Math.floor(Math.random() * n);
        if (pick === idx) pick = (pick + 1) % n;
        loadIndex(pick);
        return;
      }
      let nextIdx = idx + dir;
      if (nextIdx >= n) {
        if (repeatRef.current === "all") nextIdx = 0;
        else {
          if (manual) return;
          // End of queue with repeat off: try to append fresh suggestions.
          (async () => {
            if (endedBusyRef.current) return;
            endedBusyRef.current = true;
            try {
              const exclude = q.map((i) => i.id).join(",");
              const d = await get<{ items: Track[] }>(`/api/recommendations/next?exclude=${encodeURIComponent(exclude)}&limit=3`);
              if (queueRef.current !== q) return;
              const add = (d.items || []).filter((t) => t && !q.some((i) => i.id === t.id)).slice(0, 2).map<QueueItem>((t) => ({ ...t, qid: makeQid(t.id), suggested: true, rec: t.recommendation }));
              if (add.length) {
                const nq = [...q, ...add];
                queueRef.current = nq;
                setQueue(nq);
                loadIndex(q.length, { fromQueue: nq });
              } else {
                setIsPlaying(false);
              }
            } catch {
              setIsPlaying(false);
            } finally {
              endedBusyRef.current = false;
            }
          })();
          return;
        }
      }
      if (nextIdx < 0) nextIdx = n - 1;
      loadIndex(nextIdx);
    },
    [loadIndex]
  );

  const playTrack = useCallback(
    (track: Track, opts: PlayOptions = {}) => {
      if (!track) return;
      const a = getAudio();
      // Clicking the current track preserves position (or seeks when a time is given).
      if (currentRef.current && currentRef.current.id === track.id) {
        if (opts.queue && opts.queue.length > 1) {
          const nq = toQueue(opts.queue);
          const idx = nq.findIndex((i) => i.id === track.id);
          if (idx >= 0) {
            queueRef.current = nq;
            setQueue(nq);
            indexRef.current = idx;
            setCurrentIndex(idx);
          }
        }
        if (opts.startAt !== undefined && opts.startAt > 0) {
          try {
            a.currentTime = opts.startAt;
          } catch {
            /* ignore */
          }
          setCurrentTime(opts.startAt);
        }
        if (opts.autoplay !== false) startPlayback();
        return;
      }
      const baseQueue = opts.queue && opts.queue.length ? opts.queue : [track];
      let nq = toQueue(baseQueue);
      if (!nq.some((i) => i.id === track.id)) nq = [...nq, ...toQueue([track])];
      const idx = Math.max(0, nq.findIndex((i) => i.id === track.id));
      queueRef.current = nq;
      setQueue(nq);
      indexRef.current = idx;
      setCurrentIndex(idx);
      loadTrack(nq[idx], opts.startAt || 0, opts.autoplay !== false);
    },
    [getAudio, startPlayback, loadTrack]
  );

  const playAt = useCallback(
    (track: Track, startAtMs: number, list?: Track[]) => {
      const sec = Math.max(0, startAtMs / 1000);
      const a = getAudio();
      if (currentRef.current && currentRef.current.id === track.id) {
        try {
          a.currentTime = sec;
        } catch {
          /* ignore */
        }
        setCurrentTime(sec);
        startPlayback();
        return;
      }
      playTrack(track, { queue: list && list.length ? list : [track], startAt: sec });
    },
    [getAudio, startPlayback, playTrack]
  );

  const togglePlay = useCallback(() => {
    const a = getAudio();
    if (!currentRef.current) {
      if (queueRef.current.length) loadIndex(indexRef.current);
      return;
    }
    if (a.paused) {
      if (!a.src && hlsRef.current === null && !currentRef.current.stream_url && !currentRef.current.hls_url) {
        loadTrack(currentRef.current, currentRef.current ? currentTime : 0, true);
        return;
      }
      startPlayback();
    } else {
      a.pause();
    }
  }, [getAudio, loadIndex, loadTrack, currentTime, startPlayback]);

  const seek = useCallback(
    (seconds: number) => {
      const a = getAudio();
      const d = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : duration || 0;
      const target = clamp(seconds, 0, d || seconds);
      try {
        a.currentTime = target;
      } catch {
        /* ignore */
      }
      setCurrentTime(target);
      pendingStartRef.current = target;
      lastTickRef.current = Date.now();
    },
    [getAudio, duration]
  );

  const skip = useCallback((delta: number) => seek((audioRef.current?.currentTime || currentTime) + delta), [seek, currentTime]);

  const next = useCallback(() => advance(1, true), [advance]);
  const prev = useCallback(() => {
    const a = audioRef.current;
    if (a && a.currentTime > 3) {
      seek(0);
      return;
    }
    advance(-1, true);
  }, [advance, seek]);

  const setVolume = useCallback((v: number) => {
    const val = clamp(v, 0, 1);
    setVolumeState(val);
    if (val > 0) setMuted(false);
  }, []);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  const setSpeed = useCallback(
    (v: number, remote = true) => {
      const val = Math.round(clamp(v, 0.5, 2) * 100) / 100;
      setSpeedState(val);
      if (audioRef.current) {
        audioRef.current.playbackRate = val;
        audioRef.current.defaultPlaybackRate = val;
      }
      if (remote && auth.user) {
        patch("/api/me", { playback_speed: val }).catch(() => undefined);
      }
    },
    [auth.user]
  );

  const setRepeat = useCallback((mode: RepeatMode) => setRepeatState(mode), []);
  const cycleRepeat = useCallback(() => {
    setRepeatState((r) => (r === "off" ? "all" : r === "all" ? "one" : "off"));
  }, []);
  const toggleShuffle = useCallback(() => setShuffle((s) => !s), []);

  const addToQueue = useCallback((track: Track, opts: { playNext?: boolean; suggested?: boolean; rec?: any } = {}) => {
    if (!track) return;
    const q = queueRef.current;
    if (currentRef.current && currentRef.current.id === track.id) return;
    const existingIdx = q.findIndex((i) => i.id === track.id);
    const item: QueueItem = { ...track, qid: makeQid(track.id), suggested: !!opts.suggested, rec: opts.rec || track.recommendation };
    if (existingIdx >= 0) {
      if (opts.playNext) {
        const copy = [...q];
        const [moved] = copy.splice(existingIdx, 1);
        copy.splice(indexRef.current + 1, 0, { ...moved, ...item });
        queueRef.current = copy;
        setQueue(copy);
      }
      return;
    }
    const nq = [...q];
    if (opts.playNext) nq.splice(indexRef.current + 1, 0, item);
    else nq.push(item);
    queueRef.current = nq;
    setQueue(nq);
    if (!currentRef.current) {
      indexRef.current = 0;
      setCurrentIndex(0);
      loadTrack(nq[0], 0, true);
    }
  }, [loadTrack]);

  const clearQueue = useCallback(() => {
    flushTelemetry(true);
    const a = getAudio();
    destroyHls();
    try {
      a.pause();
    } catch {
      /* ignore */
    }
    a.removeAttribute("src");
    try {
      a.load();
    } catch {
      /* ignore */
    }
    sessionRef.current = null;
    pendingDeltaRef.current = 0;
    queueRef.current = [];
    indexRef.current = 0;
    currentRef.current = null;
    setQueue([]);
    setCurrentIndex(0);
    setCurrent(null);
    setCurrentIndex(0);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBuffered(0);
    setLoading(false);
    setAudioError(null);
    setExpandedState(false);
    fetchingSuggestionsRef.current = false;
    updateMediaSession(null);
  }, [flushTelemetry, getAudio, destroyHls, updateMediaSession]);

  const removeFromQueue = useCallback(
    (qid: string) => {
      const q = queueRef.current;
      const idx = q.findIndex((i) => i.id === qid || i.qid === qid);
      if (idx < 0) return;
      const nq = q.filter((_, i) => i !== idx);
      if (idx < indexRef.current) {
        indexRef.current -= 1;
        queueRef.current = nq;
        setQueue(nq);
        setCurrentIndex(indexRef.current);
        return;
      }
      if (idx > indexRef.current) {
        queueRef.current = nq;
        setQueue(nq);
        return;
      }
      // Removing the currently playing item.
      if (!nq.length) {
        clearQueue();
        return;
      }
      const wasPlaying = playingRef.current;
      const newIdx = Math.min(idx, nq.length - 1);
      queueRef.current = nq;
      setQueue(nq);
      indexRef.current = newIdx;
      setCurrentIndex(newIdx);
      loadTrack(nq[newIdx], 0, wasPlaying);
    },
    [clearQueue, loadTrack]
  );

  const jumpTo = useCallback(
    (index: number) => {
      const q = queueRef.current;
      if (index < 0 || index >= q.length) return;
      indexRef.current = index;
      setCurrentIndex(index);
      loadTrack(q[index], 0, true);
    },
    [loadTrack]
  );

  const setExpanded = useCallback((v: boolean) => setExpandedState(v), []);

  // Audio element event wiring (once).
  useEffect(() => {
    const a = getAudio();
    const onPlay = () => {
      setIsPlaying(true);
      lastTickRef.current = Date.now();
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState = "playing";
        } catch {
          /* ignore */
        }
      }
    };
    const onPause = () => {
      setIsPlaying(false);
      flushTelemetry(true);
      if ("mediaSession" in navigator && !a.ended) {
        try {
          navigator.mediaSession.playbackState = "paused";
        } catch {
          /* ignore */
        }
      }
    };
    const onPlaying = () => {
      setLoading(false);
      setAudioError(null);
      lastTickRef.current = Date.now();
    };
    const onWaiting = () => setLoading(true);
    const onTimeUpdate = () => {
      const t = a.currentTime || 0;
      setCurrentTime(t);
      setLoading(false);
      const now = Date.now();
      if (!a.paused && !a.ended) {
        if (lastTickRef.current > 0) {
          const delta = Math.min(2.5, (now - lastTickRef.current) / 1000);
          pendingDeltaRef.current += Math.max(0, delta);
          if (pendingDeltaRef.current >= 5) flushTelemetry(false);
        }
        lastTickRef.current = now;
        if (currentRef.current) {
          const upcoming = queueRef.current.length - 1 - indexRef.current;
          if (upcoming < 2) ensureSuggestions();
        }
      }
      // Media Session position state (throttled).
      if (now - lastPosUpdateRef.current > 900 && "mediaSession" in navigator && Number.isFinite(a.duration) && a.duration > 0) {
        lastPosUpdateRef.current = now;
        try {
          navigator.mediaSession.setPositionState({ duration: a.duration, playbackRate: a.playbackRate || 1, position: Math.min(a.currentTime || 0, a.duration) });
        } catch {
          /* ignore */
        }
      }
    };
    const onDuration = () => {
      if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration);
    };
    const onLoadedMetadata = () => {
      if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration);
      const startAt = pendingStartRef.current;
      if (startAt > 0 && (!hlsRef.current || a.currentTime === 0)) {
        try {
          a.currentTime = startAt;
        } catch {
          /* ignore */
        }
      }
    };
    const onProgress = () => {
      try {
        if (a.buffered.length && Number.isFinite(a.duration) && a.duration > 0) {
          setBuffered(Math.min(1, a.buffered.end(a.buffered.length - 1) / a.duration));
        }
      } catch {
        /* ignore */
      }
    };
    const onEnded = () => {
      flushTelemetry(true);
      setIsPlaying(false);
      if (repeatRef.current === "one") {
        beginSession(currentRef.current?.id || "");
        try {
          a.currentTime = 0;
        } catch {
          /* ignore */
        }
        startPlayback();
        return;
      }
      advance(1, false);
    };
    const onError = () => {
      // Non-HLS playback errors use progressive fallback when available.
      const cur = currentRef.current;
      if (cur && !hlsRef.current && !fallbackTriedRef.current && cur.stream_url && a.src && !a.src.includes("/api/media/stream/")) {
        fallbackTriedRef.current = true;
        loadProgressive(cur, a.currentTime || pendingStartRef.current || 0, !a.paused);
      } else if (cur && cur.stream_url && a.src && !a.src.includes("/api/media/stream/") && a.error) {
        setAudioError("media_error");
        setLoading(false);
      }
    };
    const onSeeked = () => {
      lastTickRef.current = Date.now();
    };
    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("playing", onPlaying);
    a.addEventListener("waiting", onWaiting);
    a.addEventListener("timeupdate", onTimeUpdate);
    a.addEventListener("durationchange", onDuration);
    a.addEventListener("loadedmetadata", onLoadedMetadata);
    a.addEventListener("progress", onProgress);
    a.addEventListener("ended", onEnded);
    a.addEventListener("error", onError);
    a.addEventListener("seeked", onSeeked);
    return () => {
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("playing", onPlaying);
      a.removeEventListener("waiting", onWaiting);
      a.removeEventListener("timeupdate", onTimeUpdate);
      a.removeEventListener("durationchange", onDuration);
      a.removeEventListener("loadedmetadata", onLoadedMetadata);
      a.removeEventListener("progress", onProgress);
      a.removeEventListener("ended", onEnded);
      a.removeEventListener("error", onError);
      a.removeEventListener("seeked", onSeeked);
    };
  }, [getAudio, flushTelemetry, ensureSuggestions, advance, beginSession, startPlayback, loadProgressive]);

  // Media Session action handlers.
  const actionsRef = useRef({ togglePlay, next, prev, seek, skip, clearQueue });
  actionsRef.current = { togglePlay, next, prev, seek, skip, clearQueue };
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* unsupported action */
      }
    };
    set("play", () => actionsRef.current.togglePlay());
    set("pause", () => actionsRef.current.togglePlay());
    set("previoustrack", () => actionsRef.current.prev());
    set("nexttrack", () => actionsRef.current.next());
    set("seekbackward", (d) => actionsRef.current.skip(-(d.seekOffset || 10)));
    set("seekforward", (d) => actionsRef.current.skip(d.seekOffset || 10));
    set("seekto", (d) => {
      if (typeof d.seekTime === "number") actionsRef.current.seek(d.seekTime);
    });
    set("stop", () => actionsRef.current.clearQueue());
    return () => {
      for (const act of ["play", "pause", "previoustrack", "nexttrack", "seekbackward", "seekforward", "seekto", "stop"] as MediaSessionAction[]) set(act, null);
    };
  }, []);

  // Flush telemetry when the page is hidden or unloaded.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushTelemetry(true);
    };
    const onPageHide = () => flushTelemetry(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [flushTelemetry]);

  // Keep playback state in the Media Session while playing.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = current ? (isPlaying ? "playing" : "paused") : "none";
    } catch {
      /* ignore */
    }
  }, [isPlaying, current]);

  const value = useMemo<PlayerValue>(
    () => ({
      current,
      queue,
      currentIndex,
      isPlaying,
      currentTime,
      duration,
      buffered,
      volume,
      muted,
      speed,
      repeat,
      shuffle,
      expanded,
      loading,
      audioError,
      playTrack,
      togglePlay,
      next,
      prev,
      seek,
      skip,
      setVolume,
      toggleMute,
      setSpeed,
      cycleRepeat,
      setRepeat,
      toggleShuffle,
      addToQueue,
      removeFromQueue,
      clearQueue,
      jumpTo,
      playAt,
      setExpanded,
    }),
    [current, queue, currentIndex, isPlaying, currentTime, duration, buffered, volume, muted, speed, repeat, shuffle, expanded, loading, audioError, playTrack, togglePlay, next, prev, seek, skip, setVolume, toggleMute, setSpeed, cycleRepeat, setRepeat, toggleShuffle, addToQueue, removeFromQueue, clearQueue, jumpTo, playAt, setExpanded]
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer outside PlayerProvider");
  return ctx;
}
