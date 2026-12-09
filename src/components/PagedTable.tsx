"use client";

import { useEffect, useRef, useState } from "react";
import { btnGhost, card } from "@/components/ui";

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
  const num = "min-w-8 rounded-md border px-2 py-1.5 text-xs font-medium tabular-nums";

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

/**
 * The shop's standard list table: shows `rows` 25, 50 or 100 at a time, with the
 * same page controls above and below. Rows are passed in already built (they may
 * be server-rendered), so each list keeps its own cells. The page size is
 * remembered in this browser; the current page lives in state, so the lists'
 * live refresh doesn't bounce anyone back to page 1.
 */
export function PagedTable({
  head, rows, empty, colSpan, tableClassName = "w-full text-sm", bare = false,
}: {
  head: React.ReactNode;
  rows: React.ReactNode[];
  empty: React.ReactNode;
  colSpan: number;
  tableClassName?: string;
  /** Plain table for nesting inside another card: no card frame, no shaded header. */
  bare?: boolean;
}) {
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const [page, setPage] = useState(1);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY));
      if ((PAGE_SIZES as readonly number[]).includes(saved)) setPageSize(saved);
    } catch { /* storage unavailable: keep the default */ }
  }, []);

  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages); // the list can shrink under us on refresh
  const visible = rows.slice((current - 1) * pageSize, current * pageSize);
  const showPager = total > PAGE_SIZES[0];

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
          <thead className={`${bare ? "" : "bg-slate-50 "}text-left text-xs uppercase tracking-wide text-steel`}>{head}</thead>
          <tbody className={`divide-y ${bare ? "divide-slate-200" : "divide-slate-100"}`}>
            {visible}
            {total === 0 && (
              <tr><td colSpan={colSpan} className="px-4 py-10 text-center text-steel">{empty}</td></tr>
            )}
          </tbody>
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
