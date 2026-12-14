"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { btn, btnGhost, input } from "@/components/ui";
import { importParts, type PartsImportState } from "./actions";
import { SortableTable } from "./SortableTable";

/** Not an ActionForm: the report and the chosen file both have to stay put. */
export function ImportParts() {
  const [state, dispatch, pending] = useActionState(importParts, {} as PartsImportState);
  // A report belongs to the file it was made from, so picking another hides it.
  const [stale, setStale] = useState(false);
  const report = stale ? undefined : state.report;
  const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (pending) return;
          const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
          setStale(false);
          startTransition(() => dispatch(data));
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          type="file" name="file" accept=".csv,text/csv" required aria-label="Parts CSV file"
          onChange={() => setStale(true)}
          className={`${input} min-w-0 flex-1 basis-72 file:mr-3 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-sm`}
        />
        <button className={btnGhost} name="intent" value="check" disabled={pending}>Check File</button>
        <button className={btn} name="intent" value="import" disabled={pending}>Import Parts</button>
      </form>

      {pending && <p role="status" className="text-sm text-steel">Reading your file…</p>}

      {!pending && !stale && state.error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p>
      )}

      {!pending && report && (
        <div className="space-y-4">
          <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">
            {report.imported
              ? <>{n(report.count, "part")} added
                  {report.suppliersAdded > 0 && ` and ${n(report.suppliersAdded, "new supplier")}`}.{" "}
                  <Link href="/app/parts" className="underline">View Inventory</Link></>
              : <>Nothing has been saved yet. {n(report.count, "part")} ready to import.</>}
          </p>

          {report.ignored.length > 0 && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              These columns are not recognised and {report.imported ? "were" : "will be"} left out:{" "}
              {report.ignored.join(", ")}.
            </p>
          )}

          {report.problems.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">
                {n(report.problems.length, "row")} {report.imported ? "skipped" : "will be skipped"}
              </h3>
              <SortableTable
                headers={["Row", "SKU", "Reason"]} cellClass=""
                rows={report.problems.map((p) => [String(p.row), p.sku, p.reason])}
              />
            </div>
          )}

          {report.preview.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Ready To Import</h3>
              <SortableTable
                headers={["Row", "SKU", "Description", "Category", "Bin", "Supplier", "Cost", "Price", "On Hand"]}
                rows={report.preview}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
