"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { btnGhost, card } from "@/components/ui";
import { nextSort, sortedOrder, type Sort, type SortValues } from "@/lib/sort";

export type { SortValue, SortValues } from "@/lib/sort";

export const PAGE_SIZES = [25, 50, 100] as const;
const STORAGE_KEY = "grip.listPageSize";

/** Page numbers to show: always first and last, a window around the current page, "…" for gaps. */
function pageWindow(current: number, total: number): (number | "gap")[] {
  const keep = new Set<number>([1, total, current - 1, current, current + 1]);
  if (current <= 3) { keep.add(2); keep.add(3); keep.add(4); }
  if (current >= total - 2) { keep.add(total - 1); keep.add(total - 2); keep.add(total - 3); }
  const nums = [...keep].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push("gap");
    out.push(n);
  });
  return out;
}

function Pager({
  page, pages, pageSize, total, onPage, onSize, label,
}: {
  page: number; pages: number; pageSize: number; total: number;
  onPage: (p: number) => void; onSize: (s: number) => void; label: string;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const num = "min-w-10 rounded-md border px-2 py-2 text-sm font-semibold tabular-nums";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm" role="navigation" aria-label={label}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-steel tabular-nums">Showing {from}–{to} of {total}</span>
        <label className="flex items-center gap-2 text-steel">
          Per page
          <select
            value={pageSize} onChange={(e) => onSize(Number(e.target.value))}
            aria-label="Rows per page"
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-ink"
          >
            {PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </div>

      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" className={btnGhost} disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Previous
          </button>
          {pageWindow(page, pages).map((p, i) =>
            p === "gap" ? (
              <span key={`gap-${i}`} className="px-1 text-steel" aria-hidden>…</span>
            ) : (
              <button
                key={p} type="button" onClick={() => onPage(p)}
                aria-label={`Page ${p}`} aria-current={p === page ? "page" : undefined}
                className={`${num} ${p === page ? "border-ink bg-ink text-white" : "border-slate-300 bg-white hover:bg-slate-50"}`}
              >
                {p}
              </button>
            ),
          )}
          <button type="button" className={btnGhost} disabled={page >= pages} onClick={() => onPage(page + 1)}>
            Next
          </button>
          <label className="ml-2 flex items-center gap-1 text-steel">
            Go to
            <select
              value={page} onChange={(e) => onPage(Number(e.target.value))}
              aria-label="Jump to page"
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm text-ink"
            >
              {Array.from({ length: pages }, (_, i) => i + 1).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

export type Column = {
  /** Key into each row's sort values. */
  key: string;
  /** Heading text. Leave out for an actions column, which can't be sorted. */
  label?: string;
  /** Richer heading content to show in place of `label` (which then only names the sort for assistive tech). */
  labelNode?: React.ReactNode;
  /** Pass "right" to right-align the heading (use for number, money and date columns). */
  align?: string;
  /** Padding classes for the heading cell; defaults to "px-4 py-3". */
  className?: string;
  /** Set false for a column that has no sensible order. */
  sortable?: boolean;
  /** Replaces the heading entirely (e.g. a select-all checkbox). Never sortable. */
  header?: React.ReactNode;
};

function SortHeading({
  col, sort, onSort,
}: { col: Column; sort: Sort; onSort: (key: string) => void }) {
  const base = `${col.className ?? "px-4 py-3"}${col.align === "right" ? " text-right" : ""}`;
  if (col.header !== undefined) return <th className={base}>{col.header}</th>;
  if (!col.label) return <th className={base} />;
  if (col.sortable === false) return <th className={base}>{col.label}</th>;

  const active = sort?.key === col.key;
  const ariaSort = active ? (sort!.dir === "asc" ? "ascending" : "descending") : "none";
  return (
    <th className={base} aria-sort={ariaSort}>
      <button
        type="button" onClick={() => onSort(col.key)}
        title={`Sort by ${col.label}`} aria-label={`Sort by ${col.label}`}
        className={`inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink ${active ? "text-ink" : ""}`}
      >
        {col.labelNode ?? col.label}
        <span aria-hidden className={`text-[10px] leading-none ${active ? "" : "opacity-35"}`}>
          {active ? (sort!.dir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );
}

/**
 * The shop's standard list table. Every column heading is a button that sorts the
 * list by that column (click once for ascending, again for descending, a third time
 * to go back to the list's own order). Rows are passed in already built (they may
 * be server-rendered), alongside `sortValues`, one object per row holding what each
 * column sorts by.
 *
 * With `paged` (the default) it shows `rows` 25, 50 or 100 at a time, with the same
 * page controls above and below; sorting applies to the whole list, not just the
 * visible page. The page size is remembered in this browser; the current page and
 * sort live in state, so the lists' live refresh doesn't reset either.
 */
export function PagedTable({
  head, columns, sortValues, rows, empty, colSpan, tableClassName = "w-full text-sm", bare = false, shaded = !bare, divideClassName = "divide-slate-100",
  paged = true, groups, footer,
}: {
  /** A hand-built heading row. Prefer `columns`, which makes every heading sortable. */
  head?: React.ReactNode;
  columns?: Column[];
  /** One entry per row, in the same order as `rows`. */
  sortValues?: SortValues[];
  rows: React.ReactNode[];
  empty: React.ReactNode;
  colSpan: number;
  tableClassName?: string;
  /** Plain table for nesting inside another card: no card frame, no shaded header. */
  bare?: boolean;
  /** Shade the heading row. On by default unless `bare`. */
  shaded?: boolean;
  divideClassName?: string;
  /** Set false to show every row with no page controls (short lists). */
  paged?: boolean;
  /** Optional section label per row; a label row is shown wherever it changes, until a sort is applied. */
  groups?: (string | null)[];
  footer?: React.ReactNode;
}) {
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<Sort>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY));
      if ((PAGE_SIZES as readonly number[]).includes(saved)) setPageSize(saved);
    } catch { /* storage unavailable: keep the default */ }
  }, []);

  const order = useMemo(
    () => sortedOrder(sortValues, rows.length, sort),
    [sortValues, rows.length, sort],
  );

  const total = rows.length;
  const size = paged ? pageSize : Math.max(total, 1);
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(page, pages); // the list can shrink under us on refresh
  const start = (current - 1) * size;
  const visible = order.slice(start, start + size);
  const showPager = paged && total > PAGE_SIZES[0];

  const goTo = (p: number, fromBottom: boolean) => {
    setPage(p);
    if (fromBottom) topRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const changeSize = (s: number) => {
    // Keep the first row on screen in view after the page size changes.
    const first = (current - 1) * pageSize;
    setPageSize(s);
    setPage(Math.floor(first / s) + 1);
    try { localStorage.setItem(STORAGE_KEY, String(s)); } catch { /* ignore */ }
  };
  const changeSort = (key: string) => {
    setSort((prev) => nextSort(prev, key));
    setPage(1);
  };

  const showGroups = !!groups && !sort;
  const body: React.ReactNode[] = [];
  visible.forEach((idx, n) => {
    if (showGroups) {
      const g = groups![idx];
      const prev = n === 0 ? undefined : groups![visible[n - 1]];
      if (g && (n === 0 || g !== prev)) {
        body.push(
          <tr key={`group-${idx}`} className="bg-slate-50/70">
            <td colSpan={colSpan} className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-steel">{g}</td>
          </tr>,
        );
      }
    }
    body.push(rows[idx]);
  });

  return (
    <div className="space-y-3" ref={topRef}>
      {showPager && (
        <Pager
          label="List pages (top)" page={current} pages={pages} pageSize={pageSize} total={total}
          onPage={(p) => goTo(p, false)} onSize={changeSize}
        />
      )}
      <div className={bare ? "overflow-x-auto" : `${card} overflow-x-auto`}>
        <table className={tableClassName}>
          <thead className={`${shaded ? "bg-slate-50 " : ""}text-left text-xs uppercase tracking-wide text-steel`}>
            {columns ? (
              <tr>
                {columns.map((c) => <SortHeading key={c.key} col={c} sort={sort} onSort={changeSort} />)}
              </tr>
            ) : head}
          </thead>
          <tbody className={`divide-y ${divideClassName}`}>
            {body}
            {total === 0 && (
              <tr><td colSpan={colSpan} className="px-4 py-10 text-center text-steel">{empty}</td></tr>
            )}
          </tbody>
          {footer}
        </table>
      </div>
      {showPager && (
        <Pager
          label="List pages (bottom)" page={current} pages={pages} pageSize={pageSize} total={total}
          onPage={(p) => goTo(p, true)} onSize={changeSize}
        />
      )}
    </div>
  );
}
