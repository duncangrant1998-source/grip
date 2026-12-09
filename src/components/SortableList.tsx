"use client";

import { useMemo, useState } from "react";
import { btnGhost } from "@/components/ui";
import { sortedOrder, type SortValues } from "@/lib/sort";

export type SortField = { key: string; label: string };

/**
 * For lists that aren't tables (cards, rows of tiles): a "Sort by" picker with
 * one choice per field of each item, plus a button to flip the direction.
 * `items` and `sortValues` line up one to one; with no sort chosen the list
 * keeps the order it arrived in.
 */
export function SortableList({
  items, sortValues, fields, as: Tag = "div", className = "", label = "Sort by", empty, barClassName = "mb-3",
}: {
  items: React.ReactNode[];
  sortValues: SortValues[];
  fields: SortField[];
  as?: "div" | "ul" | "section";
  className?: string;
  label?: string;
  /** Shown inside the list when there are no items. */
  empty?: React.ReactNode;
  /** Spacing classes for the sort bar (e.g. padding when the list sits inside a card). */
  barClassName?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const order = useMemo(() => sortedOrder(sortValues, items.length, sort), [sortValues, items.length, sort]);

  if (items.length < 2) return <Tag className={className}>{items.length === 0 ? empty : items}</Tag>;

  return (
    <>
      <div className={`${barClassName} flex flex-wrap items-center gap-2 text-sm text-steel`}>
        <label className="flex items-center gap-2">
          {label}
          <select
            value={sort?.key ?? ""}
            onChange={(e) => setSort(e.target.value ? { key: e.target.value, dir: sort?.dir ?? "asc" } : null)}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-ink"
          >
            <option value="">Default Order</option>
            {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
        {sort && (
          <button
            type="button" className={btnGhost}
            onClick={() => setSort({ key: sort.key, dir: sort.dir === "asc" ? "desc" : "asc" })}
            aria-label={`Sorted ${sort.dir === "asc" ? "ascending" : "descending"}; switch direction`}
          >
            {sort.dir === "asc" ? "▲ Ascending" : "▼ Descending"}
          </button>
        )}
      </div>
      <Tag className={className}>{order.map((i) => items[i])}</Tag>
    </>
  );
}

