import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, FilterX, Loader2, SlidersHorizontal, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { num, toWesternDigits } from "../../lib/format";
import { cn } from "../../components/ui";

export type SortOrder = "asc" | "desc";

function compareValues(a: any, b: any): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), "ar", { numeric: true, sensitivity: "base" });
}

const WIDTH_STORAGE_PREFIX = "tb-staff-table-widths:";

function loadStoredWidths(tableId: string): number[] | null {
  try {
    const raw = window.localStorage.getItem(WIDTH_STORAGE_PREFIX + tableId);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((n) => typeof n === "number" && Number.isFinite(n) && n > 0)) {
      return parsed.map((n: number) => Math.round(n));
    }
  } catch {
    /* ignore storage/parse failures */
  }
  return null;
}

/**
 * Staff list table with draggable column-width handles. Column widths are
 * stored per table in localStorage; double-clicking a header boundary resets
 * the table to auto widths. Works in both RTL and LTR.
 */
export function StaffResizableTable({
  tableId,
  minWidth,
  className,
  style,
  children,
  ...rest
}: {
  tableId: string;
  minWidth?: number;
} & React.TableHTMLAttributes<HTMLTableElement>) {
  const storageKey = WIDTH_STORAGE_PREFIX + tableId;
  const [widths, setWidths] = useState<number[] | null>(() => loadStoredWidths(tableId));
  const widthsRef = useRef<number[] | null>(widths);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  widthsRef.current = widths;

  useEffect(() => {
    setWidths(loadStoredWidths(tableId));
  }, [tableId]);

  useEffect(() => {
    const table = tableRef.current;
    if (!table || !widthsRef.current) return;
    const headerCount = table.tHead?.rows[0]?.children.length ?? 0;
    if (headerCount > 0 && widthsRef.current.length !== headerCount) {
      widthsRef.current = null;
      setWidths(null);
      try {
        window.localStorage.removeItem(storageKey);
      } catch {
        /* ignore */
      }
    }
  }, [tableId, storageKey, widths]);

  useEffect(() => () => dragCleanupRef.current?.(), []);

  const columnIndexFromEvent = (e: React.PointerEvent<HTMLTableElement> | React.MouseEvent<HTMLTableElement>) => {
    const table = tableRef.current;
    const th = (e.target as HTMLElement | null)?.closest?.("th") as HTMLTableCellElement | null;
    if (!table || !th || th.parentElement !== table.tHead?.rows[0]) return null;
    const rect = th.getBoundingClientRect();
    const rtl = getComputedStyle(table).direction === "rtl";
    const x = e.clientX;
    const nearEdge = rtl
      ? x >= rect.left - 4 && x <= rect.left + 9
      : x >= rect.right - 9 && x <= rect.right + 4;
    if (!nearEdge) return null;
    const cells = Array.from(table.tHead?.rows[0]?.children || []) as HTMLTableCellElement[];
    const index = cells.indexOf(th);
    return index >= 0 ? { index, cells, rtl } : null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLTableElement>) => {
    if (e.button !== 0) return;
    const hit = columnIndexFromEvent(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    const { index, cells, rtl } = hit;
    const baseWidths = widthsRef.current && widthsRef.current.length === cells.length
      ? [...widthsRef.current]
      : cells.map((cell) => Math.max(1, Math.round(cell.getBoundingClientRect().width)));
    const startX = e.clientX;
    const startWidth = baseWidths[index];
    const minW = index === 0 ? 36 : 64;
    const maxW = 1200;
    let latest = [...baseWidths];
    widthsRef.current = latest;
    setWidths(latest);

    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      dragCleanupRef.current = null;
    };
    const onMove = (ev: PointerEvent) => {
      const delta = rtl ? startX - ev.clientX : ev.clientX - startX;
      const next = Math.max(minW, Math.min(maxW, Math.round(startWidth + delta)));
      if (latest[index] === next) return;
      latest = [...latest];
      latest[index] = next;
      widthsRef.current = latest;
      setWidths(latest);
    };
    const onUp = () => {
      cleanup();
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(latest));
      } catch {
        /* ignore */
      }
    };
    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLTableElement>) => {
    if (!columnIndexFromEvent(e)) return;
    e.preventDefault();
    widthsRef.current = null;
    setWidths(null);
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
  };

  const totalWidth = widths ? widths.reduce((sum, w) => sum + w, 0) : undefined;
  return (
    <table
      {...rest}
      ref={tableRef}
      className={cn("staff-resizable-table", className)}
      style={{
        ...(widths && totalWidth
          ? { tableLayout: "fixed", width: totalWidth, minWidth: totalWidth }
          : minWidth
            ? { minWidth }
            : undefined),
        ...style,
      }}
      onPointerDown={handlePointerDown}
      onDoubleClick={handleDoubleClick}
    >
      {widths && (
        <colgroup>
          {widths.map((w, i) => (
            <col key={i} style={{ width: w }} />
          ))}
        </colgroup>
      )}
      {children}
    </table>
  );
}

export function sortRows<T>(rows: T[], sortKey: string, order: SortOrder, getters: Record<string, (row: T) => any>): T[] {
  const getter = getters[sortKey];
  if (!getter) return rows;
  const factor = order === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => compareValues(getter(a), getter(b)) * factor);
}

export function useTableSort<T>(
  rows: T[],
  getters: Record<string, (row: T) => any>,
  initialKey: string,
  initialOrder: SortOrder = "asc",
) {
  const [sortKey, setSortKey] = useState(initialKey);
  const [order, setOrder] = useState<SortOrder>(initialOrder);
  const toggleSort = (key: string) => {
    if (key === sortKey) {
      setOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setOrder("asc");
    }
  };
  return { sortKey, order, setSortKey, setOrder, toggleSort, sorted: sortRows(rows, sortKey, order, getters) };
}

export function SortableTh({
  label,
  sortKey,
  sort,
  order,
  onSort,
  className,
}: {
  label: string;
  sortKey: string;
  sort: string;
  order: SortOrder;
  onSort: (key: string) => void;
  className?: string;
}) {
  const active = sort === sortKey;
  return (
    <th
      className={cn("select-none", className)}
      aria-sort={active ? (order === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "inline-flex items-center gap-1 rounded-md px-0.5 text-start text-xs font-semibold transition hover:text-ink",
          active && "text-ink",
        )}
        title={label}
      >
        <span>{label}</span>
        {active ? (
          order === "asc" ? <ArrowUp size={12} className="shrink-0 text-brand" /> : <ArrowDown size={12} className="shrink-0 text-brand" />
        ) : (
          <ArrowUpDown size={12} className="shrink-0 opacity-40" />
        )}
      </button>
    </th>
  );
}

export function SelectAllCheckbox({
  checked,
  indeterminate,
  onChange,
  label,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate && !checked;
  }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="h-4 w-4 cursor-pointer accent-[rgb(var(--c-brand))]"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={label}
    />
  );
}

export function BulkActionBar({
  count,
  onClear,
  children,
  total,
  allMatching,
  onSelectAll,
  selectingAll,
}: {
  count: number;
  onClear: () => void;
  children: React.ReactNode;
  /** Total number of rows matching the current filters (server-paginated tables). */
  total?: number;
  /** True when every matching row (not only the current page) is selected. */
  allMatching?: boolean;
  /** Fetch and select every matching row across pages. */
  onSelectAll?: () => void;
  selectingAll?: boolean;
}) {
  const { l, locale } = useI18n();
  if (!count) return null;
  const totalKnown = typeof total === "number" && total > 0;
  const allSelected = !!allMatching && totalKnown && count >= (total as number);
  const canSelectAll = !!onSelectAll && totalKnown && count < (total as number);
  return (
    <div className="panel flex flex-wrap items-center gap-2 border-gold/40 p-3">
      <span className="rounded-full bg-gold/15 px-3 py-1 text-xs font-bold text-gold">
        {allSelected
          ? l(`المحدد: ${num(count, locale)} (كل النتائج)`, `Selected: ${count} (all results)`)
          : l(`المحدد: ${num(count, locale)}`, `Selected: ${count}`)}
      </span>
      {canSelectAll && (
        <button
          type="button"
          onClick={onSelectAll}
          disabled={selectingAll}
          className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-3 py-1 text-xs font-bold text-brand transition hover:bg-brand/20 disabled:opacity-50"
        >
          {selectingAll && <Loader2 size={13} className="animate-spin" />}
          {l(`تحديد كل النتائج المطابقة (${num(total as number, locale)})`, `Select all ${total} matching results`)}
        </button>
      )}
      {children}
      <button
        type="button"
        onClick={onClear}
        className="btn-icon h-8 w-8"
        title={l("إلغاء التحديد", "Clear selection")}
        aria-label={l("إلغاء التحديد", "Clear selection")}
      >
        <X size={14} />
      </button>
    </div>
  );
}

// ===========================================================================
// Column filters — shared parsing / matching (mirrors backend/app/table_filters.py)
// ===========================================================================
const FILTER_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const FILTER_ALEFS = /[\u0622\u0623\u0625\u0671]/g;

/** Lower-case, fold Arabic diacritics/alef variants, convert digits and collapse spaces. */
export function normalizeFilterText(value: unknown): string {
  return toWesternDigits(String(value ?? "").normalize("NFKC").toLowerCase())
    .replace(FILTER_DIACRITICS, "")
    .replace(FILTER_ALEFS, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

/** Every whitespace-separated term must appear in at least one of the values. */
export function matchesTextFilter(query: string, values: unknown[]): boolean {
  const terms = normalizeFilterText(query).split(" ").filter(Boolean);
  if (!terms.length) return true;
  const hay = normalizeFilterText(values.filter((v) => v !== null && v !== undefined && v !== "").join(" "));
  return terms.every((term) => hay.includes(term));
}

export type NumericQuery = { op: "=" | ">" | ">=" | "<" | "<=" | "between"; a: number; b?: number };

function parseNumberToken(token: string): number | null {
  const tok = toWesternDigits(token.trim());
  if (/^\d+(?:\.\d+)?$/.test(tok)) return Number(tok);
  const match = tok.match(/^(?:(\d+):)?(\d{1,3}):([0-5]?\d)$/);
  if (!match) return null;
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/** Parses `n`, `>n`, `>=n`, `<n`, `<=n`, `=n`, ranges `a-b` / `a..b` and durations `m:ss` / `h:mm:ss`. */
export function parseNumberFilter(raw: string): NumericQuery | null {
  const text = toWesternDigits(String(raw ?? "")).trim().replace(/\s+/g, "").slice(0, 40);
  if (!text) return null;
  for (const op of [">=", "<=", ">", "<", "==", "="]) {
    if (text.startsWith(op)) {
      const value = parseNumberToken(text.slice(op.length));
      if (value === null) return null;
      return { op: (op === "==" ? "=" : op) as NumericQuery["op"], a: value };
    }
  }
  for (const separator of ["..", "-"]) {
    const idx = text.indexOf(separator, 1);
    if (idx > 0) {
      const a = parseNumberToken(text.slice(0, idx));
      const b = parseNumberToken(text.slice(idx + separator.length));
      if (a === null || b === null) return null;
      return { op: "between", a, b };
    }
  }
  const value = parseNumberToken(text);
  if (value === null) return null;
  return { op: "=", a: value };
}

export function numericFilterValid(raw: string): boolean {
  return !String(raw ?? "").trim() || parseNumberFilter(raw) !== null;
}

/** True when any of the row's numeric values satisfies the query. */
export function matchesNumericFilter(raw: string, values: Array<number | null | undefined>): boolean {
  const parsed = parseNumberFilter(raw);
  if (!parsed) return true;
  return values.some((v) => {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return false;
    const n = Number(v);
    switch (parsed.op) {
      case "=":
        return n === parsed.a;
      case ">":
        return n > parsed.a;
      case ">=":
        return n >= parsed.a;
      case "<":
        return n < parsed.a;
      case "<=":
        return n <= parsed.a;
      case "between":
        return n >= parsed.a && n <= (parsed.b ?? parsed.a);
    }
  });
}

export type DateQuery = { from?: Date; to?: Date };

function validDay(y: number, m: number, d: number): Date | null {
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

function dayEdge(year: number, month: number, day: number, edge: "start" | "end"): Date | null {
  const dayStart = validDay(year, month, day);
  if (!dayStart) return null;
  return edge === "start" ? dayStart : new Date(year, month - 1, day, 23, 59, 59, 999);
}

/** Day, month or year token → local start/end boundary. */
function parseDayToken(token: string, edge: "start" | "end"): Date | null {
  let match = token.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return dayEdge(Number(match[1]), Number(match[2]), Number(match[3]), edge);
  match = token.match(/^(\d{4})-(\d{2})$/);
  if (match) {
    const y = Number(match[1]);
    const mo = Number(match[2]);
    if (mo < 1 || mo > 12) return null;
    return edge === "start" ? new Date(y, mo - 1, 1, 0, 0, 0, 0) : new Date(y, mo, 0, 23, 59, 59, 999);
  }
  match = token.match(/^(\d{4})$/);
  if (match) {
    const y = Number(match[1]);
    return edge === "start" ? new Date(y, 0, 1, 0, 0, 0, 0) : new Date(y, 11, 31, 23, 59, 59, 999);
  }
  return null;
}

/**
 * Parses `YYYY-MM-DD` (whole day), `>= / <= / > / <` prefixes, `a..b` ranges
 * and `YYYY-MM` / `YYYY` prefixes. Returns local-time boundaries.
 */
export function parseDateFilter(raw: string): DateQuery | null {
  const text = toWesternDigits(String(raw ?? "")).trim().replace(/\s+/g, "");
  if (!text) return null;
  for (const op of [">=", "<=", ">", "<"]) {
    if (text.startsWith(op)) {
      const edge = op === ">=" || op === ">" ? "start" : "end";
      const day = parseDayToken(text.slice(op.length), edge);
      if (!day) return null;
      if (op === ">=") return { from: day };
      if (op === "<=") return { to: day };
      if (op === ">") return { from: new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 0, 0, 0, 0) };
      return { to: new Date(day.getTime() - 1) };
    }
  }
  const rangeIdx = text.indexOf("..");
  if (rangeIdx > 0) {
    const from = parseDayToken(text.slice(0, rangeIdx), "start");
    const to = parseDayToken(text.slice(rangeIdx + 2), "end");
    if (!from || !to) return null;
    return { from, to };
  }
  const from = parseDayToken(text, "start");
  if (!from) return null;
  return { from, to: parseDayToken(text, "end") || undefined };
}

export function dateFilterValid(raw: string): boolean {
  return !String(raw ?? "").trim() || parseDateFilter(raw) !== null;
}

/** True when any of the row's date values (ISO strings) falls inside the query window. */
export function matchesDateFilter(raw: string, values: Array<string | null | undefined>): boolean {
  const parsed = parseDateFilter(raw);
  if (!parsed) return true;
  return values.some((v) => {
    if (!v) return false;
    const t = new Date(v).getTime();
    if (Number.isNaN(t)) return false;
    if (parsed.from && t < parsed.from.getTime()) return false;
    if (parsed.to && t > parsed.to.getTime()) return false;
    return true;
  });
}

export type FilterOption = { value: string; label: string };
export type ColumnFilterKind = "text" | "select" | "number" | "date";

export type ColumnFilterDef<T = any> = {
  key: string;
  type: ColumnFilterKind;
  /** Localised accessible name, e.g. "Filter by performer". */
  label: string;
  placeholder?: string;
  /** Tooltip / syntax hint. */
  title?: string;
  options?: FilterOption[];
  /** Value that means "no filter" for this control (defaults to ""). */
  inactiveValue?: string;
  /** Row value(s) to match against. Text joins all values; select/number/date match if any value matches. */
  values: (row: T) => unknown;
};

/** True when a filter control holds a value that actually narrows the rows. */
export function filterActive(def: ColumnFilterDef<any>, value: string | undefined): boolean {
  const raw = value ?? "";
  const inactive = def.inactiveValue ?? "";
  if (raw === inactive) return false;
  switch (def.type) {
    case "text":
      return raw.trim() !== "";
    case "select":
      return raw !== "";
    case "number":
      return parseNumberFilter(raw) !== null;
    case "date":
      return parseDateFilter(raw) !== null;
  }
}

/** Client-side column filtering for tables whose rows are fully loaded. */
export function applyColumnFilters<T>(rows: T[], defs: ColumnFilterDef<T>[], filters: Record<string, string>): T[] {
  const active = defs.filter((def) => filterActive(def, filters[def.key]));
  if (!active.length) return rows;
  return rows.filter((row) =>
    active.every((def) => {
      const raw = filters[def.key] ?? "";
      const extracted = def.values(row);
      const list = Array.isArray(extracted) ? extracted : [extracted];
      switch (def.type) {
        case "text":
          return matchesTextFilter(raw, list);
        case "select":
          return list.some((v) => String(v ?? "") === raw);
        case "number":
          return matchesNumericFilter(raw, list.map((v) => (v === null || v === undefined || v === "" ? null : Number(v))));
        case "date":
          return matchesDateFilter(raw, list.map((v) => (v ? String(v) : null)));
      }
    }),
  );
}

/** State + filtering for client-side tables. `onChange` runs whenever a filter changes (e.g. clear selection). */
export function useColumnFilters<T>(rows: T[], defs: ColumnFilterDef<T>[], onFilterChange?: () => void) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const setFilter = (key: string, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    onFilterChange?.();
  };
  const clear = () => {
    setFilters({});
    onFilterChange?.();
  };
  const filtered = applyColumnFilters(rows, defs, filters);
  const activeCount = defs.filter((def) => filterActive(def, filters[def.key])).length;
  return { filters, setFilter, clear, filtered, activeCount };
}

/** Debounce a fast-changing value (e.g. column filter inputs before a server request). */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const tm = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(tm);
  }, [value, delay]);
  return debounced;
}

const FILTER_INPUT_CLS =
  "h-8 w-full min-w-0 rounded-lg border bg-bg/60 px-2 py-1 text-[11px] font-normal text-ink outline-none transition placeholder:text-muted/60 focus:border-brand focus:ring-1 focus:ring-brand/25";

function ColumnFilterInput<T>({ def, value, onChange }: { def: ColumnFilterDef<T>; value: string; onChange: (value: string) => void }) {
  const invalid = (def.type === "number" && !numericFilterValid(value)) || (def.type === "date" && !dateFilterValid(value));
  const cls = cn(FILTER_INPUT_CLS, invalid ? "border-danger/60" : "border-line/70", def.type === "select" && "cursor-pointer");
  const label = def.label;
  if (def.type === "select") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={cls} aria-label={label} title={def.title || label}>
        {(def.options || []).map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={def.placeholder}
      className={cn(cls, def.type === "date" && "ltr")}
      dir={def.type === "date" ? "ltr" : undefined}
      aria-label={label}
      aria-invalid={invalid || undefined}
      title={def.title || label}
      autoComplete="off"
      spellCheck={false}
    />
  );
}

/** One filter definition, several stacked sub-filters for a composite column, or null for an unsortable/unfilterable column. */
export type FilterCellDef = ColumnFilterDef<any> | ColumnFilterDef<any>[] | null;

/**
 * A second header row holding one filter control per column. The leading
 * checkbox cell doubles as the "clear all column filters" button when active.
 */
export function TableFilterToggle({
  open,
  onToggle,
  activeCount = 0,
  onClear,
}: {
  open: boolean;
  onToggle: () => void;
  activeCount?: number;
  onClear?: () => void;
}) {
  const { l, locale } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="btn-secondary btn-sm"
      >
        <SlidersHorizontal size={14} />
        {open ? l("إخفاء عوامل التصفية", "Hide filters") : l("إظهار عوامل التصفية", "Show filters")}
        {activeCount > 0 && (
          <span className="rounded-full bg-gold/20 px-1.5 py-0.5 text-[10px] font-bold text-gold">{num(activeCount, locale)}</span>
        )}
      </button>
      {activeCount > 0 && onClear && (
        <button type="button" onClick={onClear} className="btn-ghost btn-sm text-danger">
          <FilterX size={14} /> {l("مسح عوامل التصفية", "Clear filters")}
        </button>
      )}
    </div>
  );
}

export function ColumnFilterRow({
  cells,
  values,
  onChange,
  onClear,
  activeCount = 0,
  visible = true,
}: {
  cells: FilterCellDef[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onClear?: () => void;
  activeCount?: number;
  visible?: boolean;
}) {
  const { l } = useI18n();
  if (!visible) return null;
  return (
    <tr className="bg-surface2/30 align-top">
      <th className="w-8 !px-2 !py-1.5 align-middle">
        {onClear && activeCount > 0 ? (
          <button
            type="button"
            onClick={onClear}
            className="grid h-7 w-7 place-items-center rounded-lg text-danger transition hover:bg-danger/10"
            title={l(`إزالة عوامل التصفية (${num(activeCount, "ar")})`, `Clear filters (${activeCount})`)}
            aria-label={l("إزالة عوامل التصفية", "Clear filters")}
          >
            <FilterX size={14} />
          </button>
        ) : null}
      </th>
      {cells.map((cell, idx) => {
        const defs = cell === null ? [] : Array.isArray(cell) ? cell : [cell];
        return (
          <th key={idx} className="whitespace-normal !px-2 !py-1.5 font-normal">
            {defs.length > 0 && (
              <div className={cn("flex flex-col gap-1.5", defs.length > 1 ? "min-w-[124px]" : "min-w-[96px]")}>
                {defs.map((def) => (
                  <ColumnFilterInput key={def.key} def={def} value={values[def.key] ?? ""} onChange={(v) => onChange(def.key, v)} />
                ))}
              </div>
            )}
          </th>
        );
      })}
    </tr>
  );
}
