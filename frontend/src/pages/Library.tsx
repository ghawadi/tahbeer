import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Edit3,
  Heart,
  ListMusic,
  ListPlus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import { useAuth, useToast } from "../context/AppContexts";
import { usePlayer } from "../context/PlayerContext";
import { del, errText, get, patch, post, put, qs, type Track } from "../lib/api";
import { formatDuration, num, countPhrase } from "../lib/format";
import { Button, Cover, EmptyState, Field, Modal, PageLoader, Spinner, Tabs, cn } from "../components/ui";
import { TrackRow, performerLine } from "../components/tracks";

const FAV_SORTS = [
  { value: "favorited_at", ar: "تاريخ الإضافة للمفضلة", en: "Date favorited" },
  { value: "title", ar: "العنوان", en: "Title" },
  { value: "upload_date", ar: "تاريخ النشر", en: "Upload date" },
  { value: "play_count", ar: "عدد مرات التشغيل", en: "Play count" },
  { value: "length", ar: "المدة", en: "Length" },
  { value: "performer", ar: "المؤدي", en: "Performer" },
];

export default function LibraryPage() {
  const { t, l, locale, to } = useI18n();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const nav = useNavigate();
  const location = useLocation();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get("tab") === "playlists" ? "playlists" : "favorites";
  const [favs, setFavs] = useState<Track[]>([]);
  const [favLoading, setFavLoading] = useState(true);
  const [favQ, setFavQ] = useState("");
  const [favSort, setFavSort] = useState("favorited_at");
  const [favOrder, setFavOrder] = useState("desc");
  const [playlists, setPlaylists] = useState<any[]>([]);
  const [plLoading, setPlLoading] = useState(true);
  const [plSort, setPlSort] = useState("custom");
  const [selectedPl, setSelectedPl] = useState<string | null>(sp.get("playlist"));
  const [plDetail, setPlDetail] = useState<any | null>(null);
  const [plDetailLoading, setPlDetailLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const player = usePlayer();
  const favTimer = useRef<number | null>(null);
  const [favQDeb, setFavQDeb] = useState("");

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      nav(`${to("/login")}?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
    }
  }, [user, authLoading, nav, to, location.pathname, location.search]);

  useEffect(() => {
    if (favTimer.current) window.clearTimeout(favTimer.current);
    favTimer.current = window.setTimeout(() => setFavQDeb(favQ.trim()), 280);
    return () => {
      if (favTimer.current) window.clearTimeout(favTimer.current);
    };
  }, [favQ]);

  const loadFavs = useCallback(async () => {
    if (!user) return;
    setFavLoading(true);
    try {
      const d = await get(`/api/favorites${qs({ q: favQDeb, sort: favSort, order: favOrder })}`);
      setFavs(d.items || []);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setFavLoading(false);
    }
  }, [user, favQDeb, favSort, favOrder, toast, locale]);

  useEffect(() => {
    if (tab === "favorites") loadFavs();
  }, [tab, loadFavs]);

  const loadPlaylists = useCallback(async () => {
    if (!user) return;
    setPlLoading(true);
    try {
      const d = await get(`/api/playlists?sort=${plSort}`);
      setPlaylists(d.items || []);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setPlLoading(false);
    }
  }, [user, plSort, toast, locale]);

  useEffect(() => {
    if (tab === "playlists") loadPlaylists();
  }, [tab, loadPlaylists]);

  const loadPlDetail = useCallback(
    async (pid: string | null) => {
      if (!pid || !user) {
        setPlDetail(null);
        return;
      }
      setPlDetailLoading(true);
      try {
        const d = await get(`/api/playlists/${pid}`);
        setPlDetail(d);
      } catch (e: any) {
        if (e?.status === 404) {
          setSelectedPl(null);
          setPlDetail(null);
        } else toast(errText(e, locale), "error");
      } finally {
        setPlDetailLoading(false);
      }
    },
    [user, toast, locale]
  );

  useEffect(() => {
    if (tab === "playlists" && selectedPl) loadPlDetail(selectedPl);
    else if (!selectedPl) setPlDetail(null);
  }, [tab, selectedPl, loadPlDetail]);

  const switchTab = (id: string) => {
    const next = new URLSearchParams(sp);
    if (id === "favorites") { next.delete("tab"); next.delete("playlist"); setSelectedPl(null); }
    else { next.set("tab", "playlists"); }
    setSp(next, { replace: true });
  };

  const openPlaylist = (pid: string | null) => {
    setSelectedPl(pid);
    const next = new URLSearchParams(sp);
    next.set("tab", "playlists");
    if (pid) next.set("playlist", pid); else next.delete("playlist");
    setSp(next, { replace: true });
  };

  const createPlaylist = async () => {
    if (!newName.trim()) return;
    setBusy("create");
    try {
      const d = await post("/api/playlists", { name: newName.trim(), description: newDesc.trim() });
      toast(l("أُنشئت قائمة التشغيل.", "Playlist created."), "success");
      setCreateOpen(false);
      setNewName("");
      setNewDesc("");
      await loadPlaylists();
      openPlaylist(d.playlist.id);
      window.dispatchEvent(new CustomEvent("tb-library-changed"));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const savePlaylistEdit = async () => {
    if (!selectedPl || !editName.trim()) return;
    setBusy("edit");
    try {
      await patch(`/api/playlists/${selectedPl}`, { name: editName.trim(), description: editDesc.trim() });
      toast(l("حُدّثت قائمة التشغيل.", "Playlist updated."), "success");
      setEditOpen(false);
      await Promise.all([loadPlaylists(), loadPlDetail(selectedPl)]);
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const deletePlaylist = async (pid: string) => {
    setBusy(`del-${pid}`);
    try {
      await del(`/api/playlists/${pid}`);
      toast(l("حُذفت قائمة التشغيل.", "Playlist deleted."), "success");
      if (selectedPl === pid) openPlaylist(null);
      await loadPlaylists();
      window.dispatchEvent(new CustomEvent("tb-library-changed"));
    } catch (e) {
      toast(errText(e, locale), "error");
    } finally {
      setBusy(null);
    }
  };

  const movePlaylist = async (pid: string, dir: -1 | 1) => {
    const idx = playlists.findIndex((p) => p.id === pid);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= playlists.length) return;
    if (plSort !== "custom") {
      setPlSort("custom");
      toast(l("الترتيب المخصص يتطلب وضع الترتيب على «مخصص».", "Custom ordering requires the sort mode “Custom”."), "info");
      return;
    }
    const ids = playlists.map((p) => p.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    setPlaylists((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      return ids.map((id) => map.get(id)).filter(Boolean);
    });
    try {
      await put("/api/playlists/order", { playlist_ids: ids });
    } catch (e) {
      toast(errText(e, locale), "error");
      loadPlaylists();
    }
  };

  const playAllFavorites = () => {
    if (!favs.length) return;
    player.playTrack(favs[0], { queue: favs });
  };
  const playAllPlaylist = (shuffle = false) => {
    if (!plDetail?.items?.length) return;
    let list = [...(plDetail.items as Track[])];
    if (shuffle) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    }
    player.playTrack(list[0], { queue: shuffle ? list : (plDetail.items as Track[]) });
  };

  const reorderPlaylistItems = async (index: number, dir: -1 | 1) => {
    if (!plDetail) return;
    const target = index + dir;
    if (target < 0 || target >= plDetail.items.length) return;
    const ids = plDetail.items.map((i: any) => i.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    const map = new Map<string, any>(plDetail.items.map((i: any) => [i.id, i]));
    const optimistic = ids.map((id) => map.get(id));
    setPlDetail({ ...plDetail, items: optimistic });
    try {
      await put(`/api/playlists/${plDetail.playlist.id}/reorder`, { track_ids: ids });
      loadPlDetail(plDetail.playlist.id);
    } catch (e) {
      toast(errText(e, locale), "error");
      loadPlDetail(plDetail.playlist.id);
    }
  };

  const removePlaylistItem = async (trackId: string) => {
    if (!plDetail) return;
    try {
      await del(`/api/playlists/${plDetail.playlist.id}/items/${trackId}`);
      setPlDetail({ ...plDetail, items: plDetail.items.filter((i: any) => i.id !== trackId) });
      toast(l("أُزيل التسجيل من قائمة التشغيل.", "Recording removed from playlist."), "success");
      loadPlaylists();
    } catch (e) {
      toast(errText(e, locale), "error");
    }
  };

  if (authLoading || (!user && !authLoading)) return <PageLoader />;

  return (
    <div className="container-page py-7">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="kicker"><Heart size={14} /> {l("مساحتك الخاصة", "Your private space")}</div>
          <h1 className="mt-1 font-display text-3xl font-bold sm:text-4xl">{t("library")}</h1>
          <p className="mt-2 max-w-2xl text-sm leading-7 text-muted">{l("مفضلاتك وقوائم تشغيلك محفوظة في حسابك وتظهر هنا على جميع أجهزتك.", "Your favorites and playlists are saved to your account and appear here across all your devices.")}</p>
        </div>
        <Tabs
          value={tab}
          onChange={switchTab}
          tabs={[
            { id: "favorites", label: l("المفضلة", "Favorites"), count: favs.length || undefined },
            { id: "playlists", label: l("قوائم التشغيل", "Playlists"), count: playlists.length || undefined },
          ]}
        />
      </div>

      {tab === "favorites" && (
        <section>
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[200px] flex-1">
              <input value={favQ} onChange={(e) => setFavQ(e.target.value)} className="input h-10 rounded-full pe-9 text-sm" placeholder={l("ابحث في المفضلة…", "Search favorites…")} aria-label={t("search")} />
              {favQ && <button type="button" onClick={() => setFavQ("")} className="absolute end-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted hover:bg-surface2"><X size={14} /></button>}
            </div>
            <select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={favSort} onChange={(e) => setFavSort(e.target.value)} aria-label={t("sort_by")}>
              {FAV_SORTS.map((s) => <option key={s.value} value={s.value}>{l(`ترتيب: ${s.ar}`, `Sort: ${s.en}`)}</option>)}
            </select>
            <button type="button" className="btn-icon h-10 w-10" onClick={() => setFavOrder((o) => (o === "asc" ? "desc" : "asc"))} title={favOrder === "asc" ? l("تصاعدي", "Ascending") : l("تنازلي", "Descending")} aria-label={l("عكس الترتيب", "Reverse order")}>
              <ArrowUpDown size={16} />
            </button>
            <Button
              size="sm"
              variant="secondary"
              className="h-10"
              onClick={() => {
                setFavs((prev) => {
                  const copy = [...prev];
                  for (let i = copy.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [copy[i], copy[j]] = [copy[j], copy[i]];
                  }
                  return copy;
                });
              }}
              icon={<Shuffle size={15} />}
            >
              {l("خلط", "Shuffle")}
            </Button>
            <Button size="sm" className="h-10" onClick={playAllFavorites} disabled={!favs.length} icon={player.isPlaying && favs.some((f) => f.id === player.current?.id) ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current" />}>{l("تشغيل الكل", "Play all")}</Button>
          </div>
          {favLoading && !favs.length ? (
            <div className="space-y-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[76px]" />)}</div>
          ) : !favs.length ? (
            <EmptyState
              icon={<Heart size={26} />}
              title={favQ ? l("لا توجد مفضلات تطابق بحثك", "No favorites match your search") : l("مفضلتك فارغة", "Your favorites list is empty")}
              description={l("اضغط على أيقونة القلب في أي تسجيل لإضافته هنا والوصول إليه بسرعة.", "Tap the heart on any recording to save it here for quick access.")}
              action={<Link to={to("/browse")} className="btn-primary btn-sm">{t("browse")}</Link>}
            />
          ) : (
            <div className="space-y-2">
              <AnimatePresence>
                {favs.map((tr, i) => (
                  <motion.div key={tr.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.2 }}>
                    <TrackRow track={tr} queue={favs} index={i} onChanged={loadFavs} />
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </section>
      )}

      {tab === "playlists" && (
        <section className="grid gap-6 lg:grid-cols-[330px_minmax(0,1fr)]">
          {/* Playlists list */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <select className="input h-10 w-auto rounded-full py-1.5 text-xs font-semibold" value={plSort} onChange={(e) => setPlSort(e.target.value)} aria-label={l("ترتيب القوائم", "Playlist ordering")}>
                <option value="custom">{l("ترتيب مخصص", "Custom order")}</option>
                <option value="name_asc">{l("الاسم: أ – ي", "Name ascending")}</option>
                <option value="name_desc">{l("الاسم: ي – أ", "Name descending")}</option>
              </select>
              <Button size="sm" onClick={() => { setNewName(""); setNewDesc(""); setCreateOpen(true); }} icon={<Plus size={15} />}>{l("قائمة جديدة", "New playlist")}</Button>
            </div>
            {plLoading && !playlists.length ? (
              <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-20" />)}</div>
            ) : !playlists.length ? (
              <EmptyState icon={<ListMusic size={24} />} title={l("لا توجد قوائم تشغيل", "No playlists yet")} description={l("أنشئ قائمتك الأولى لتنظيم التسجيلات التي تحبها.", "Create your first playlist to organise recordings you love.")} action={<Button size="sm" onClick={() => setCreateOpen(true)} icon={<Plus size={15} />}>{l("قائمة جديدة", "New playlist")}</Button>} />
            ) : (
              <ul className="space-y-2">
                {playlists.map((pl, idx) => {
                  const active = selectedPl === pl.id;
                  return (
                    <li key={pl.id}>
                      <div className={cn("group rounded-2xl border p-2.5 transition", active ? "border-gold/60 bg-gold/[0.07]" : "border-line/70 bg-surface hover:bg-surface2/60")}>
                        <button type="button" onClick={() => openPlaylist(pl.id)} className="flex w-full items-center gap-3 text-start">
                          <div className="grid h-14 w-14 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded-xl bg-surface2">
                            {pl.cover_urls?.length ? pl.cover_urls.slice(0, 4).map((u: string, i: number) => <img key={i} src={u} alt="" className="h-full w-full object-cover" />) : <div className="col-span-2 row-span-2 grid place-items-center text-gold"><ListMusic size={20} /></div>}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-1 font-display text-base font-bold">{pl.name}</div>
                            <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">{l(`${countPhrase(pl.item_count, "ar", "recording")} • ${formatDuration(pl.duration_sec, locale)}`, `${countPhrase(pl.item_count, "en", "recording")} • ${formatDuration(pl.duration_sec, locale)}`)}</div>
                            {pl.description && <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">{pl.description}</div>}
                          </div>
                        </button>
                        <div className="mt-2 flex items-center justify-between gap-1">
                          <span className="text-[10px] text-muted">{l("الترتيب", "Order")}: {plSort === "custom" ? num(pl.position + 1, locale) : "—"}</span>
                          <div className="flex items-center gap-1">
                            {plSort === "custom" && (
                              <>
                                <button type="button" onClick={() => movePlaylist(pl.id, -1)} disabled={idx === 0} className="btn-icon h-7 w-7" aria-label={l("تقديم", "Move up")} title={l("تقديم", "Move up")}><ArrowUp size={13} /></button>
                                <button type="button" onClick={() => movePlaylist(pl.id, 1)} disabled={idx === playlists.length - 1} className="btn-icon h-7 w-7" aria-label={l("تأخير", "Move down")} title={l("تأخير", "Move down")}><ArrowDown size={13} /></button>
                              </>
                            )}
                            <button type="button" onClick={() => { setEditName(pl.name); setEditDesc(pl.description || ""); setSelectedPl(pl.id); setEditOpen(true); }} className="btn-icon h-7 w-7" aria-label={t("edit")} title={t("edit")}><Edit3 size={13} /></button>
                            <button type="button" onClick={() => deletePlaylist(pl.id)} disabled={busy === `del-${pl.id}`} className="btn-icon h-7 w-7 hover:border-danger/50 hover:text-danger" aria-label={t("delete")} title={t("delete")}>{busy === `del-${pl.id}` ? <Spinner size={12} /> : <Trash2 size={13} />}</button>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Playlist detail */}
          <div className="min-w-0">
            {!selectedPl ? (
              <EmptyState icon={<ListMusic size={26} />} title={l("اختر قائمة تشغيل", "Select a playlist")} description={l("اختر قائمة من القائمة المجاورة لعرض تسجيلاتها وإعادة ترتيبها وتشغيلها.", "Choose a playlist on the side to view, reorder and play its recordings.")} />
            ) : plDetailLoading && !plDetail ? (
              <div className="skeleton h-80" />
            ) : plDetail ? (
              <div className="panel overflow-hidden">
                <div className="relative border-b border-line/70 bg-gradient-to-br from-brand/15 via-surface to-gold/10 p-5 sm:p-6">
                  <div className="pattern-stars pointer-events-none absolute inset-0 opacity-30" />
                  <div className="relative flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="kicker"><ListMusic size={14} /> {l("قائمة تشغيل", "Playlist")}</div>
                      <h2 className="mt-1 font-display text-2xl font-bold sm:text-3xl">{plDetail.playlist.name}</h2>
                      {plDetail.playlist.description && <p className="mt-2 max-w-2xl text-sm leading-7 text-muted">{plDetail.playlist.description}</p>}
                      <div className="mt-3 text-xs text-muted">{l(`${countPhrase(plDetail.playlist.item_count, "ar", "recording")} • المدة ${formatDuration(plDetail.playlist.duration_sec, locale)}`, `${countPhrase(plDetail.playlist.item_count, "en", "recording")} • ${formatDuration(plDetail.playlist.duration_sec, locale)}`)}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" onClick={() => playAllPlaylist(false)} disabled={!plDetail.items.length} icon={<Play size={15} className="fill-current" />}>{l("تشغيل الكل", "Play all")}</Button>
                      <Button size="sm" variant="secondary" onClick={() => playAllPlaylist(true)} disabled={!plDetail.items.length} icon={<Shuffle size={15} />}>{l("خلط وتشغيل", "Shuffle")}</Button>
                      <Button size="sm" variant="secondary" onClick={() => { setEditName(plDetail.playlist.name); setEditDesc(plDetail.playlist.description || ""); setEditOpen(true); }} icon={<Edit3 size={15} />}>{t("edit")}</Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => deletePlaylist(plDetail.playlist.id)} icon={<Trash2 size={15} />}>{t("delete")}</Button>
                    </div>
                  </div>
                </div>
                <div className="p-4 sm:p-5">
                  {!plDetail.items.length ? (
                    <EmptyState icon={<ListPlus size={24} />} title={l("القائمة فارغة", "This playlist is empty")} description={l("أضف تسجيلات من صفحاتها أو من زر «أضف إلى قائمة تشغيل» أو من التحديد الجماعي في صفحة الاستكشاف.", "Add recordings from their pages, the “Add to playlist” button, or bulk selection in Browse.")} action={<Link to={to("/browse")} className="btn-secondary btn-sm">{t("browse")}</Link>} />
                  ) : (
                    <ol className="space-y-2">
                      {plDetail.items.map((tr: Track, idx: number) => (
                        <li key={tr.id} className="flex items-center gap-2">
                          <div className="flex flex-col gap-1">
                            <button type="button" onClick={() => reorderPlaylistItems(idx, -1)} disabled={idx === 0} className="grid h-6 w-6 place-items-center rounded-lg border border-line bg-surface text-muted hover:text-ink disabled:opacity-30" aria-label={l("تحريك لأعلى", "Move up")} title={l("تحريك لأعلى", "Move up")}><ArrowUp size={12} /></button>
                            <button type="button" onClick={() => reorderPlaylistItems(idx, 1)} disabled={idx === plDetail.items.length - 1} className="grid h-6 w-6 place-items-center rounded-lg border border-line bg-surface text-muted hover:text-ink disabled:opacity-30" aria-label={l("تحريك لأسفل", "Move down")} title={l("تحريك لأسفل", "Move down")}><ArrowDown size={12} /></button>
                          </div>
                          <span className="w-7 shrink-0 text-center font-display text-sm font-bold text-muted">{num(idx + 1, locale)}</span>
                          <div className="min-w-0 flex-1">
                            <TrackRow track={tr} queue={plDetail.items} index={idx} showActions={false} right={<button type="button" onClick={() => removePlaylistItem(tr.id)} className="btn-icon h-8 w-8 hover:border-danger/50 hover:text-danger" aria-label={l("إزالة من القائمة", "Remove from playlist")} title={l("إزالة من القائمة", "Remove from playlist")}><X size={15} /></button>} />
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      )}

      {/* Create playlist modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={l("قائمة تشغيل جديدة", "New playlist")} size="sm" footer={<><Button variant="secondary" onClick={() => setCreateOpen(false)}>{t("cancel")}</Button><Button onClick={createPlaylist} loading={busy === "create"} disabled={!newName.trim()} icon={<Plus size={16} />}>{l("إنشاء", "Create")}</Button></>}>
        <div className="space-y-4">
          <Field label={l("اسم القائمة", "Playlist name")} required>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} placeholder={l("مثال: تأملات الفجر", "e.g. Morning reflections")} onKeyDown={(e) => e.key === "Enter" && createPlaylist()} />
          </Field>
          <Field label={l("وصف قصير (اختياري)", "Short description (optional)")}>
            <textarea className="input min-h-[80px]" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} maxLength={400} />
          </Field>
        </div>
      </Modal>

      {/* Edit playlist modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={l("تعديل قائمة التشغيل", "Edit playlist")} size="sm" footer={<><Button variant="secondary" onClick={() => setEditOpen(false)}>{t("cancel")}</Button><Button onClick={savePlaylistEdit} loading={busy === "edit"} disabled={!editName.trim()} icon={<Save size={16} />}>{t("save")}</Button></>}>
        <div className="space-y-4">
          <Field label={l("اسم القائمة", "Playlist name")} required>
            <input className="input" value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={80} />
          </Field>
          <Field label={l("الوصف", "Description")}>
            <textarea className="input min-h-[80px]" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} maxLength={400} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
