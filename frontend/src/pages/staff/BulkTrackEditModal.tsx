import React, { useEffect, useState } from "react";
import { AlertTriangle, Save } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../context/AppContexts";
import { errText, get, post } from "../../lib/api";
import { arCount, countPhrase, num } from "../../lib/format";
import { mergeBulkResponses, postInChunks } from "../../lib/staffUtils";
import { Button, Field, Modal, cn } from "../../components/ui";
import { PerformersInput, PlaceInput, RecordingDateInput, TagsInput } from "../../components/inputs";
import { HadithRefsEditor, QuranRefsEditor, type HadithRef, type QuranRef } from "./StaffWidgets";

/**
 * Shared comprehensive bulk metadata editor used both on the staff tracks
 * table and on the public browse page (staff selection mode). It mirrors the
 * single-track editor and public metadata contract: title, genre, place,
 * location category, performers, date, maqamat, lyricists, riwaya/Quran refs,
 * Hadith book/refs, custom tags and artwork.
 */
export function BulkTrackEditModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const { t, l, locale } = useI18n();
  const { toast } = useToast();
  const [options, setOptions] = useState<any | null>(null);
  const [surahs, setSurahs] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [genreId, setGenreId] = useState("");
  const [placeName, setPlaceName] = useState("");
  const [clearPlace, setClearPlace] = useState(false);
  const [locationCategoryId, setLocationCategoryId] = useState("");
  const [addPerformers, setAddPerformers] = useState<string[]>([]);
  const [removePerformers, setRemovePerformers] = useState<string[]>([]);
  const [recDate, setRecDate] = useState("");
  const [clearDate, setClearDate] = useState(false);
  const [addMaqamat, setAddMaqamat] = useState<string[]>([]);
  const [removeMaqamat, setRemoveMaqamat] = useState<string[]>([]);
  const [lyricists, setLyricists] = useState("");
  const [clearLyricists, setClearLyricists] = useState(false);
  const [riwayaId, setRiwayaId] = useState("");
  const [quranRefs, setQuranRefs] = useState<QuranRef[]>([]);
  const [clearQuranRefs, setClearQuranRefs] = useState(false);
  const [hadithBook, setHadithBook] = useState("");
  const [clearHadithBook, setClearHadithBook] = useState(false);
  const [hadithRefs, setHadithRefs] = useState<HadithRef[]>([]);
  const [clearHadithRefs, setClearHadithRefs] = useState(false);
  const [addTags, setAddTags] = useState<string[]>([]);
  const [removeTags, setRemoveTags] = useState<string[]>([]);
  const [remoteArt, setRemoteArt] = useState("");
  const [removeArt, setRemoveArt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    get("/api/options").then(setOptions).catch(() => undefined);
    get("/api/surahs").then((d) => setSurahs(d.surahs || [])).catch(() => undefined);
  }, []);

  const toggleList = (list: string[], setList: (v: string[]) => void, name: string) => {
    setList(list.includes(name) ? list.filter((x) => x !== name) : [...list, name]);
  };

  const save = async () => {
    setError(null);
    const fields: Record<string, any> = {};
    if (title.trim()) fields.title = title.trim();
    if (genreId) fields.genre_id = genreId;
    if (clearPlace) fields.place_id = null;
    else if (placeName.trim()) fields.place_name = placeName.trim();
    if (locationCategoryId === "__clear__") fields.location_category_id = null;
    else if (locationCategoryId) fields.location_category_id = locationCategoryId;
    if (addPerformers.length) fields.add_performer_names = addPerformers;
    if (removePerformers.length) fields.remove_performer_names = removePerformers;
    if (clearDate) fields.recording_date = "";
    else if (recDate.trim()) fields.recording_date = recDate.trim();
    if (addMaqamat.length) fields.add_maqamat = addMaqamat;
    if (removeMaqamat.length) fields.remove_maqamat = removeMaqamat;
    if (clearLyricists) fields.lyricists = [];
    else if (lyricists.trim()) fields.lyricists = lyricists.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    if (riwayaId) fields.riwaya_id = riwayaId;
    if (clearQuranRefs) fields.quran_refs = [];
    else if (quranRefs.length) fields.quran_refs = quranRefs;
    if (clearHadithBook) fields.hadith_book = "";
    else if (hadithBook.trim()) fields.hadith_book = hadithBook.trim();
    if (clearHadithRefs) fields.hadith_refs = [];
    else if (hadithRefs.length) fields.hadith_refs = hadithRefs;
    if (addTags.length) fields.add_tags = addTags;
    if (removeTags.length) fields.remove_tags = removeTags;
    if (remoteArt.trim()) fields.artwork_remote_url = remoteArt.trim();
    if (removeArt) fields.remove_artwork = true;
    if (!Object.keys(fields).length) {
      setError(l("اختر حقلاً واحداً على الأقل للتعديل الجماعي.", "Choose at least one field to bulk edit."));
      return;
    }
    setBusy(true);
    try {
      const d = mergeBulkResponses(await postInChunks("/api/staff/tracks/bulk", ids, { action: "edit", fields }, 100));
      const failed = (d.results || []).filter((r: any) => !r.ok).length;
      toast(
        l(
          `عُدّلت بيانات ${arCount(d.changed, "recording")}.${failed ? ` فشل ${num(failed, locale)}.` : ""}`,
          `Updated metadata for ${countPhrase(d.changed, "en", "recording")}.${failed ? ` ${failed} failed.` : ""}`,
        ),
        failed ? "info" : "success",
      );
      onDone();
      onClose();
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setBusy(false);
    }
  };

  const maqamatAll: any[] = options?.maqamat || [];
  const riwayat: any[] = options?.riwayat || [];
  const categories: any[] = options?.location_categories || [];

  return (
    <Modal
      open
      onClose={onClose}
      title={l(`تعديل بيانات المحدد (${num(ids.length, locale)})`, `Bulk edit selected (${ids.length})`)}
      size="full"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>{t("cancel")}</Button>
          <Button onClick={save} loading={busy} icon={<Save size={16} />}>{l("تطبيق التعديل", "Apply changes")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <p className="flex items-start gap-2 rounded-2xl border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs leading-6 text-danger"><AlertTriangle size={15} className="mt-1 shrink-0" /> {error}</p>}
        <p className="text-xs leading-6 text-muted">{l("اترك أي حقل فارغاً لعدم تغييره. الحقول الموقّعة المعدّلة تعيد وسم الملف الرئيسي وتوقيعه وترفع الإصدار بمقدار 1. الحقول الخاصة بنوع تسجيل معيّن تُطبَّق على التسجيلات المطابقة فقط ضمن المحدد.", "Leave any field empty to keep it unchanged. Edited signed fields re-tag and re-sign the master and increment its version by 1. Type-specific fields apply only to matching recordings in the selection.")}</p>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={l("العنوان (استبدال — اختياري)", "Title (replace — optional)")}>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder={l("اتركه فارغاً لعدم تغيير العنوان", "Leave empty to keep the title")} />
          </Field>
          <Field label={l("نوع التسجيل", "Recording type")}>
            <select className="input" value={genreId} onChange={(e) => setGenreId(e.target.value)}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              {(options?.genres || []).map((g: any) => <option key={g.id} value={g.id}>{locale === "ar" ? g.name_ar : g.name_en || g.name_ar}</option>)}
            </select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field group label={l("مكان التسجيل", "Recording place")}>
            <PlaceInput value={placeName} onChange={(v) => { setPlaceName(v); if (v) setClearPlace(false); }} options={options?.places || []} disabled={clearPlace} />
            <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-danger))]" checked={clearPlace} onChange={(e) => { setClearPlace(e.target.checked); if (e.target.checked) setPlaceName(""); }} />
              {l("إزالة المكان من المحدد", "Clear the place on selected tracks")}
            </label>
          </Field>
          <Field label={l("فئة المكان", "Location category")}>
            <select className="input" value={locationCategoryId} onChange={(e) => setLocationCategoryId(e.target.value)}>
              <option value="">{l("بدون تغيير", "No change")}</option>
              <option value="__clear__">{l("إزالة فئة المكان", "Clear location category")}</option>
              {categories.map((c: any) => <option key={c.id} value={c.id}>{locale === "ar" ? c.name_ar : c.name_en || c.name_ar}</option>)}
            </select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field group label={l("إضافة مؤدين", "Add performers")}>
            <PerformersInput value={addPerformers} onChange={setAddPerformers} options={options?.performers || []} />
          </Field>
          <Field group label={l("إزالة مؤدين (اكتب أسماءهم كما هي)", "Remove performers (type exact names)")}>
            <TagsInput value={removePerformers} onChange={setRemovePerformers} placeholder={l("اسم المؤدي ثم Enter…", "Performer name then Enter…")} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field group label={l("تاريخ التسجيل", "Recording date")}>
            <RecordingDateInput value={recDate} onChange={setRecDate} locale={locale} disabled={clearDate} />
            <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-danger))]" checked={clearDate} onChange={(e) => { setClearDate(e.target.checked); if (e.target.checked) setRecDate(""); }} />
              {l("مسح تاريخ التسجيل من المحدد", "Clear recording date on selected tracks")}
            </label>
          </Field>
          <div className="grid gap-4">
            <Field label={l("إضافة مقامات", "Add maqamat")}>
              <div className="flex flex-wrap gap-1.5">
                {maqamatAll.map((m: any) => (
                  <button key={m.name_ar} type="button" onClick={() => toggleList(addMaqamat, setAddMaqamat, m.name_ar)} className={cn("chip py-1.5 transition", addMaqamat.includes(m.name_ar) && "chip-active")}>{m.name_ar}</button>
                ))}
              </div>
            </Field>
            <Field label={l("إزالة مقامات", "Remove maqamat")}>
              <div className="flex flex-wrap gap-1.5">
                {maqamatAll.map((m: any) => (
                  <button key={m.name_ar} type="button" onClick={() => toggleList(removeMaqamat, setRemoveMaqamat, m.name_ar)} className={cn("chip py-1.5 transition", removeMaqamat.includes(m.name_ar) && "chip-active")}>{m.name_ar}</button>
                ))}
              </div>
            </Field>
          </div>
        </div>

        <div className="rounded-2xl border border-line/70 bg-bg/35 p-4">
          <div className="mb-3 text-xs font-bold text-muted">{l("حقول خاصة بنوع التسجيل (تُطبَّق على التسجيلات المطابقة فقط)", "Type-specific fields (applied only to matching recordings)")}</div>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={l("كاتب الكلمات (للأناشيد والحداء — استبدال)", "Lyricists (nasheeds & hidaa — replace)")}>
                <input className="input" value={lyricists} onChange={(e) => { setLyricists(e.target.value); if (e.target.value) setClearLyricists(false); }} disabled={clearLyricists} placeholder={l("أسماء مفصولة بفاصلة", "Comma-separated names")} />
                <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-danger))]" checked={clearLyricists} onChange={(e) => { setClearLyricists(e.target.checked); if (e.target.checked) setLyricists(""); }} />
                  {l("مسح كاتبي الكلمات", "Clear lyricists")}
                </label>
              </Field>
              <Field label={l("الرواية (للتلاوات)", "Riwaya (recitations)")}>
                <select className="input" value={riwayaId} onChange={(e) => setRiwayaId(e.target.value)}>
                  <option value="">{l("بدون تغيير", "No change")}</option>
                  <option value="hafs">{l("حفص عن عاصم", "Hafs")}</option>
                  {riwayat.filter((r: any) => r.id !== "hafs").map((r: any) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                </select>
              </Field>
            </div>
            <Field label={l("مجموعات السور والآيات (للتلاوات — استبدال)", "Surah/ayah sets (recitations — replace)")}>
              <QuranRefsEditor value={quranRefs} onChange={(v) => { setQuranRefs(v); if (v.length) setClearQuranRefs(false); }} surahs={surahs} allowEmpty />
              <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-danger))]" checked={clearQuranRefs} onChange={(e) => { setClearQuranRefs(e.target.checked); if (e.target.checked) setQuranRefs([]); }} />
                {l("مسح مراجع السور والآيات", "Clear Quran surah/ayah refs")}
              </label>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={l("كتاب الحديث (للأحاديث — استبدال)", "Hadith book (Hadith — replace)")}>
                <input className="input" value={hadithBook} onChange={(e) => { setHadithBook(e.target.value); if (e.target.value) setClearHadithBook(false); }} disabled={clearHadithBook} maxLength={200} />
                <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-danger))]" checked={clearHadithBook} onChange={(e) => { setClearHadithBook(e.target.checked); if (e.target.checked) setHadithBook(""); }} />
                  {l("مسح كتاب الحديث", "Clear Hadith book")}
                </label>
              </Field>
              <Field label={l("الفصول والأرقام (للأحاديث — استبدال)", "Chapters and numbers (Hadith — replace)")}>
                <HadithRefsEditor value={hadithRefs} onChange={(v) => { setHadithRefs(v); if (v.length) setClearHadithRefs(false); }} allowEmpty />
                <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-[rgb(var(--c-danger))]" checked={clearHadithRefs} onChange={(e) => { setClearHadithRefs(e.target.checked); if (e.target.checked) setHadithRefs([]); }} />
                  {l("مسح الفصول والأرقام", "Clear chapters and numbers")}
                </label>
              </Field>
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field group label={l("إضافة وسوم", "Add tags")}>
            <TagsInput value={addTags} onChange={setAddTags} placeholder={l("وسم ثم Enter…", "Tag then Enter…")} />
          </Field>
          <Field group label={l("إزالة وسوم (اكتبها كما هي)", "Remove tags (exact text)")}>
            <TagsInput value={removeTags} onChange={setRemoveTags} placeholder={l("وسم ثم Enter…", "Tag then Enter…")} />
          </Field>
        </div>

        <div className="rounded-2xl border border-line/70 bg-bg/35 p-4">
          <div className="mb-2 text-xs font-bold text-muted">{l("الغلاف", "Artwork")}</div>
          <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
            <Field label={l("استبدال الغلاف برابط HTTPS (اختياري)", "Replace artwork with an HTTPS URL (optional)")}>
              <input className="input ltr text-xs" dir="ltr" value={remoteArt} onChange={(e) => { setRemoteArt(e.target.value); if (e.target.value) setRemoveArt(false); }} placeholder="https://example.com/cover.jpg" />
            </Field>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-bg/35 px-3 py-2.5 text-xs">
              <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--c-danger))]" checked={removeArt} onChange={(e) => { setRemoveArt(e.target.checked); if (e.target.checked) setRemoteArt(""); }} />
              {l("إزالة الغلاف المخصص واستعادة الغلاف المولّد", "Remove custom artwork and restore the generated cover")}
            </label>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-muted">{l("الغلاف جزء من الحمولة الموقّعة؛ أي تغيير فيه يعيد وسم الرئيسي وتوقيعه ويزيد الإصدار بمقدار 1 (مع تعديلات البيانات الأخرى في نفس العملية).", "Artwork is part of the signed payload; changing it re-tags/re-signs the master and increments the version by 1 (in the same operation as other metadata edits).")}</p>
        </div>
      </div>
    </Modal>
  );
}
