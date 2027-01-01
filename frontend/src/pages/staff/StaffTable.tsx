import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, X } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { num } from "../../lib/format";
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

export function BulkActionBar({ count, onClear, children }: { count: number; onClear: () => void; children: React.ReactNode }) {
  const { l, locale } = useI18n();
  if (!count) return null;
  return (
    <div className="panel flex flex-wrap items-center gap-2 border-gold/40 p-3">
      <span className="rounded-full bg-gold/15 px-3 py-1 text-xs font-bold text-gold">
        {l(`المحدد: ${num(count, locale)}`, `Selected: ${count}`)}
      </span>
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
