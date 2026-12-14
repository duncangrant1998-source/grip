import { PagedTable } from "@/components/PagedTable";
import { ClickRow } from "@/components/ClickRow";
import type { SortValue } from "@/lib/sort";

export type ReportColumn<T> = {
  label: string;
  /** What the column sorts by. */
  value: (row: T) => SortValue;
  /** What the cell shows; the sort value when left out. */
  cell?: (row: T) => React.ReactNode;
  align?: "right";
};

/** A titled report list where every column sorts. */
export function SortedTable<T>({
  title, blurb, columns, rows, rowKey, href, empty,
}: {
  title: string;
  blurb?: string;
  columns: ReportColumn<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  href?: (row: T) => string;
  empty: string;
}) {
  const cells = (row: T) =>
    columns.map((c) => (
      <td key={c.label} className={`px-4 py-2.5 ${c.align === "right" ? "text-right tabular-nums" : ""}`}>
        {c.cell ? c.cell(row) : c.value(row)}
      </td>
    ));

  return (
    <section className="space-y-2">
      <div>
        <h2 className="font-semibold">{title}</h2>
        {blurb && <p className="text-xs text-steel">{blurb}</p>}
      </div>
      <PagedTable
        colSpan={columns.length}
        empty={empty}
        columns={columns.map((c) => ({ key: c.label, label: c.label, align: c.align }))}
        sortValues={rows.map((r) => Object.fromEntries(columns.map((c) => [c.label, c.value(r)])))}
        rows={rows.map((r) =>
          href
            ? <ClickRow key={rowKey(r)} href={href(r)}>{cells(r)}</ClickRow>
            : <tr key={rowKey(r)}>{cells(r)}</tr>,
        )}
      />
    </section>
  );
}
