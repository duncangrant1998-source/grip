"use client";

import { useState } from "react";
import { PagedTable } from "@/components/PagedTable";

/** A list of plain text cells that sorts by any of its columns. */
export function SortableTable({
  headers, rows, empty = "Nothing to show.", cellClass = "whitespace-nowrap",
}: {
  headers: string[];
  rows: string[][];
  empty?: string;
  cellClass?: string;
}) {
  const [sort, setSort] = useState<{ col: number; desc: boolean } | null>(null);
  const sorted = sort
    ? [...rows].sort((a, b) =>
        (sort.desc ? -1 : 1) * (a[sort.col] ?? "").localeCompare(b[sort.col] ?? "", undefined, { numeric: true }))
    : rows;

  return (
    <PagedTable
      colSpan={headers.length}
      empty={empty}
      head={
        <tr>
          {headers.map((h, col) => (
            <th key={h} className="whitespace-nowrap px-3 py-2"
              aria-sort={sort?.col === col ? (sort.desc ? "descending" : "ascending") : undefined}>
              <button type="button" className="font-semibold uppercase hover:text-ink"
                onClick={() => setSort({ col, desc: sort?.col === col && !sort.desc })}>
                {h}{sort?.col === col ? (sort.desc ? " ↓" : " ↑") : ""}
              </button>
            </th>
          ))}
        </tr>
      }
      rows={sorted.map((r, i) => (
        <tr key={i}>
          {r.map((v, col) => <td key={col} className={`px-3 py-2 align-top ${cellClass}`}>{v}</td>)}
        </tr>
      ))}
    />
  );
}
